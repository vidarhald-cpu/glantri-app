import { describe, expect, it } from "vitest";

import {
  resolveScenarioParticipantStateReplacement,
  ScenarioParticipantStateWriteRefusal,
} from "./playerFacingScenarioParticipant";
import { scenarioParticipantStateSchema, type ScenarioParticipantState } from "./scenario";

/**
 * Whole-state replacements are decided against the participant as stored
 * under the write's row lock. These pin the decision itself; the API integration test pins the
 * stored rows over real HTTP.
 */
const REVISION = "2026-11-26T10:00:00.000Z";

function storedState(): ScenarioParticipantState {
  return scenarioParticipantStateSchema.parse({
    combat: { declarationSubmittedByUserId: "player-1", lastDeclarationNotes: "before" },
    combatEffects: {
      criticalBleedAccumulator: {
        lastProcessedRound: 2,
        remainder: { denominator: 10, numerator: 7 },
      },
      effects: [
        {
          createdAt: REVISION,
          damage: 6,
          effectGroup: "none",
          id: "damage-1",
          sourceEventId: "event-1",
          targetParticipantId: "participant-1",
          type: "physical_damage",
          updatedAt: REVISION,
        },
      ],
      events: [{ createdAt: REVISION, id: "event-1", targetParticipantId: "participant-1" }],
    },
    equipment: {},
    health: { currentHp: 10, maxHp: 16 },
    resources: {},
  });
}

const current = () => ({ state: storedState(), updatedAt: REVISION });
const gm = { authority: "gm" as const, userId: "gm-1" };

function refusalOf(run: () => unknown): ScenarioParticipantStateWriteRefusal {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(ScenarioParticipantStateWriteRefusal);
    return error as ScenarioParticipantStateWriteRefusal;
  }
  throw new Error("expected a refusal");
}

describe("whole-state participant replacement", () => {
  it("refuses a GM or player save that names no revision, or a stale one", () => {
    for (const writer of [gm, { authority: "player" as const, userId: "player-1" }]) {
      const missing = refusalOf(() =>
        resolveScenarioParticipantStateReplacement({
          current: current(),
          submittedState: storedState(),
          writer,
        }),
      );
      expect([missing.code, missing.status]).toEqual(["participant_state_revision_required", 400]);
      const stale = refusalOf(() =>
        resolveScenarioParticipantStateReplacement({
          current: current(),
          expectedParticipantRevision: "2026-11-26T09:59:59.999Z",
          submittedState: storedState(),
          writer,
        }),
      );
      expect([stale.code, stale.status]).toEqual(["participant_state_changed", 409]);
    }
  });

  it("refuses a GM save that omits, empties or changes the combat effects", () => {
    const { combatEffects, ...withoutEffects } = storedState();
    const changed = structuredClone(combatEffects!);
    changed.criticalBleedAccumulator = undefined;
    for (const submittedState of [
      withoutEffects as ScenarioParticipantState,
      { ...storedState(), combatEffects: { effects: [], events: [] } },
      { ...storedState(), combatEffects: changed },
    ]) {
      const error = refusalOf(() =>
        resolveScenarioParticipantStateReplacement({
          current: current(),
          expectedParticipantRevision: REVISION,
          submittedState,
          writer: gm,
        }),
      );
      expect([error.code, error.status]).toEqual(["participant_combat_effects_protected", 409]);
    }
  });

  it("applies a GM save with identical effects, keeping the stored effects object and setting the attribution", () => {
    const now = current();
    const submitted = storedState();
    submitted.combat.lastDeclarationNotes = "GM note";
    submitted.combat.declarationSubmittedByUserId = "someone-else";

    const next = resolveScenarioParticipantStateReplacement({
      current: now,
      expectedParticipantRevision: REVISION,
      submittedState: submitted,
      writer: gm,
    });

    expect(next.combat.lastDeclarationNotes).toBe("GM note");
    expect(next.combatEffects).toBe(now.state.combatEffects);
    expect(next.combat.declarationSubmittedByUserId).toBe("gm-1");
  });

  it("keeps the stored effects for a system writer, without a revision", () => {
    const now = current();
    const { combatEffects: _omitted, ...submitted } = storedState();

    const next = resolveScenarioParticipantStateReplacement({
      current: now,
      submittedState: submitted as ScenarioParticipantState,
      writer: { authority: "system" },
    });

    expect(next.combatEffects).toBe(now.state.combatEffects);
  });

  it("keeps the GM-owned maxHp for a player save and accepts the same save without the change", () => {
    const player = { authority: "player" as const, userId: "player-1" };
    const raised = storedState();
    raised.health.maxHp = 99;

    const error = refusalOf(() =>
      resolveScenarioParticipantStateReplacement({
        current: current(),
        expectedParticipantRevision: REVISION,
        submittedState: raised,
        writer: player,
      }),
    );
    expect([error.code, error.status, error.fields]).toEqual([
      "participant_state_gm_only",
      403,
      ["health"],
    ]);

    const echoed = storedState();
    echoed.combat.lastDeclarationNotes = "after";
    const next = resolveScenarioParticipantStateReplacement({
      current: current(),
      expectedParticipantRevision: REVISION,
      submittedState: echoed,
      writer: player,
    });
    expect(next.health.maxHp).toBe(16);
    expect(next.combat.lastDeclarationNotes).toBe("after");
  });

  // This version has no separate equipment write rule, so the allow-list protects
  // equipment and ammunition itself.
  it("refuses a player's ammunition or equipment change and keeps both from storage otherwise", () => {
    const player = { authority: "player" as const, userId: "player-1" };
    const withAmmo = storedState();
    withAmmo.resources = { ...withAmmo.resources, ammo: 99 };
    const withEquipment = storedState();
    withEquipment.equipment = { ...withEquipment.equipment, readyItemIds: ["item-x"] };

    for (const [field, submittedState] of [
      ["resources", withAmmo],
      ["equipment", withEquipment],
    ] as const) {
      const error = refusalOf(() =>
        resolveScenarioParticipantStateReplacement({
          current: current(),
          expectedParticipantRevision: REVISION,
          submittedState,
          writer: player,
        }),
      );
      expect([error.code, error.status, error.fields]).toEqual([
        "participant_state_gm_only",
        403,
        [field],
      ]);
    }

    const next = resolveScenarioParticipantStateReplacement({
      current: current(),
      expectedParticipantRevision: REVISION,
      submittedState: storedState(),
      writer: player,
    });
    expect(next.equipment).toEqual(storedState().equipment);
    expect(next.resources).toEqual(storedState().resources);
  });
});
