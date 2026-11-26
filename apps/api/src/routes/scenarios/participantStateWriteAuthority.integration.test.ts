import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AuthService, EncounterService, ScenarioService, prisma } from "@glantri/database";
import {
  createTestCampaign,
  createTestCharacter,
  createTestUser,
  resetTestDatabase,
} from "@glantri/database/testing";
import { scenarioParticipantStateSchema, type ScenarioParticipantState } from "@glantri/domain";

import { buildApiServer } from "../../app";
import { SESSION_COOKIE_NAME } from "../../lib/sessionAuth";

/**
 * The write authority over a Scenario participant's state, measured over
 * real HTTP against the task database. Every assertion reads the stored row back with a real
 * query: its `stateJson`, its `updatedAt` and the Scenario event log.
 *
 * - A player's whole-state save takes only what the player owns (declaration and intent fields,
 *   combat-context selections). Each protected field changed alone is refused with a coded 403,
 *   nothing is written and nothing is logged; the same save echoing the received values applies.
 *   The declaration's attribution is set by the server.
 * - A GM's whole-state save never changes the stored combat effects (bleed accumulator included):
 *   an omitted, emptied, changed or stale copy is refused, and a save built before a concurrent
 *   `combatEffectsChange` cannot undo it. Identical effects pass byte-equal.
 * - Both name the revision they were built from; a stale or missing revision is refused.
 * - `participant_state_updated` and `participant_added` carry the actor and provenance.
 *
 * Gated on `GLANTRI_DB_MODE === "task"`; run API DB suites with `--no-file-parallelism`.
 */

const hasTaskApplicationDatabase =
  process.env.GLANTRI_DB_MODE === "task" && Boolean(process.env.DATABASE_URL);
const origin = "http://localhost:3360";
const NOW = "2026-11-26T15:00:00.000Z";

type State = ScenarioParticipantState;

const provenanceOf = (payload: unknown) => (payload as { provenance?: unknown }).provenance;

async function sessionCookie(userId: string): Promise<string> {
  const { token } = await new AuthService().createSessionForUser(userId);
  return `${SESSION_COOKIE_NAME}=${token}`;
}

function committedEffects(targetParticipantId: string) {
  return {
    criticalBleedAccumulator: {
      lastProcessedRound: 2,
      remainder: { denominator: 10, numerator: 7 },
    },
    effects: [
      {
        createdAt: NOW,
        damage: 20,
        effectGroup: "none",
        generalDamage: 0,
        id: "eff-dmg-1",
        location: "torso",
        sourceEventId: "evt-1",
        status: "active",
        targetParticipantId,
        type: "physical_damage",
        updatedAt: NOW,
      },
      {
        bleedState: { accumulatedTenths: 13, initializedRound: 1, lastHealthCheckRound: 2 },
        createdAt: NOW,
        damage: 0,
        effectGroup: "bleed",
        generalDamage: 0,
        id: "eff-bleed-1",
        sourceEventId: "evt-1",
        status: "active",
        targetParticipantId,
        type: "bleed",
        updatedAt: NOW,
      },
    ],
    events: [
      {
        createdAt: NOW,
        description: "Hit",
        id: "evt-1",
        sourceLabel: "Fixture hit",
        sourceType: "combat_action",
        targetParticipantId,
      },
    ],
  };
}

if (!hasTaskApplicationDatabase) {
  describe.skip("participant state write authority (task database not configured)", () => {});
} else {
  describe("participant state write authority", () => {
    let app: FastifyInstance;

    beforeEach(async () => {
      await resetTestDatabase(prisma);
      vi.stubEnv("WEB_ORIGIN", origin);
      vi.stubEnv("LOG_LEVEL", "silent");
      app = buildApiServer();
      await app.ready();
    });

    afterEach(async () => {
      await app.close();
      vi.unstubAllEnvs();
    });

    const request = (
      method: "GET" | "POST" | "PUT",
      cookie: string,
      url: string,
      payload?: unknown,
    ) =>
      app.inject({
        headers: { cookie, origin },
        method,
        payload: payload as Record<string, unknown> | undefined,
        url,
      });

    async function seed() {
      const gm = await createTestUser(prisma, { displayName: "State GM", roles: ["game_master"] });
      const player = await createTestUser(prisma, { displayName: "State Player" });
      const campaign = await createTestCampaign(prisma, gm.id, { status: "active" });
      const pc = await createTestCharacter(prisma, player.id, { name: "State PC" });
      const npc = await createTestCharacter(prisma, gm.id, { name: "State NPC" });
      for (const character of [pc, npc]) {
        await prisma.campaignRosterEntry.create({
          data: {
            campaignId: campaign.id,
            category: "pc",
            sourceId: character.id,
            sourceType: "character",
          },
        });
      }
      const scenario = await new ScenarioService().createScenario({
        campaignId: campaign.id,
        name: "State live",
        status: "live",
      });
      const gmCookie = await sessionCookie(gm.id);
      const playerCookie = await sessionCookie(player.id);
      const add = async (characterId: string, controlledByUserId: string) => {
        const response = await request(
          "POST",
          gmCookie,
          `/scenarios/${scenario.id}/participants/character`,
          { characterId, controlledByUserId },
        );
        expect(response.statusCode, response.body).toBe(200);
        return response.json<{ participant: { id: string } }>().participant.id;
      };
      const pcId = await add(pc.id, player.id);
      const npcId = await add(npc.id, gm.id);
      // Committed damage (20 HP), a bleed with its accumulator, and GM-set mechanical values.
      for (const id of [pcId, npcId]) {
        const row = await prisma.scenarioParticipant.findUniqueOrThrow({ where: { id } });
        const state = row.stateJson as State;
        // Stored in the shape every real write stores (schema defaults applied).
        await prisma.scenarioParticipant.update({
          data: {
            stateJson: scenarioParticipantStateSchema.parse({
              ...state,
              combat: {
                ...state.combat,
                combatContext: {
                  ...state.combat.combatContext,
                  modifierBuckets: {
                    ...state.combat.combatContext.modifierBuckets,
                    situationObSkill: [
                      { id: "bucket-gm-1", notes: "GM penalty", scope: "until", value: -30 },
                    ],
                  },
                },
                declarationSubmittedByUserId: player.id,
              },
              combatEffects: committedEffects(id),
              conditions: [{ id: "cond-gm-stun", label: "Stunned (GM)", severity: "major" }],
              health: { ...state.health, currentHp: 16, maxHp: 16 },
              modifiers: [{ id: "mod-gm-1", label: "GM penalty", value: -20 }],
            }) as object,
          },
          where: { id },
        });
      }
      return { campaign, gm, gmCookie, npcId, pcId, player, playerCookie, scenario };
    }

    type Fixture = Awaited<ReturnType<typeof seed>>;

    async function stored(participantId: string) {
      const row = await prisma.scenarioParticipant.findUniqueOrThrow({
        where: { id: participantId },
      });
      return {
        events: await prisma.scenarioEventLog.count({ where: { participantId } }),
        state: row.stateJson as State,
        stateText: JSON.stringify(row.stateJson),
        updatedAt: row.updatedAt.toISOString(),
      };
    }

    async function received(fixture: Fixture) {
      const response = await request(
        "GET",
        fixture.playerCookie,
        `/scenarios/${fixture.scenario.id}/my-participant`,
      );
      expect(response.statusCode, response.body).toBe(200);
      return response.json<{ participant: { state: State; updatedAt: string } }>().participant;
    }

    async function gmRead(fixture: Fixture, participantId: string) {
      const response = await request(
        "GET",
        fixture.gmCookie,
        `/scenarios/${fixture.scenario.id}/participants`,
      );
      expect(response.statusCode, response.body).toBe(200);
      return response
        .json<{ participants: Array<{ id: string; state: State; updatedAt: string }> }>()
        .participants.find((participant) => participant.id === participantId)!;
    }

    const putState = (
      fixture: Fixture,
      cookie: string,
      participantId: string,
      body: Record<string, unknown>,
    ) =>
      request(
        "PUT",
        cookie,
        `/scenarios/${fixture.scenario.id}/participants/${participantId}/state`,
        body,
      );

    /** Every stored value a player refusal must never carry. */
    function expectNoStoredValues(body: string, fixture: Fixture) {
      for (const secret of [
        "Stunned (GM)",
        "GM penalty",
        "mod-gm-1",
        "bucket-gm-1",
        "eff-dmg-1",
        "eff-bleed-1",
        "criticalBleedAccumulator",
        'combatEffects":{',
        fixture.npcId,
        fixture.gm.id,
        fixture.player.id,
      ]) {
        expect(body, secret).not.toContain(secret);
      }
    }

    describe("player whole-state save", () => {
      it("a player save keeps the GM-owned maxHp: 403, the stored row and log unchanged, maxHp still 16 after reload", async () => {
        const fixture = await seed();
        const before = await stored(fixture.pcId);
        const mine = await received(fixture);

        const response = await putState(fixture, fixture.playerCookie, fixture.pcId, {
          expectedParticipantRevision: mine.updatedAt,
          state: { ...mine.state, health: { ...mine.state.health, maxHp: 99 } },
        });

        expect(response.statusCode, response.body).toBe(403);
        expect(response.json()).toEqual({
          code: "participant_state_gm_only",
          error: "Only the GM can change health. Nothing was changed.",
          fields: ["health"],
        });
        expectNoStoredValues(response.body, fixture);
        expect(await stored(fixture.pcId)).toEqual(before);
        expect((await received(fixture)).state.health.maxHp).toBe(16);
      });

      it("refuses a player change to each GM-owned field, one at a time, writing and logging nothing", async () => {
        const fixture = await seed();
        const mine = await received(fixture);
        const base = mine.state;
        const cases: Array<[string, State]> = [
          ["health", { ...base, health: { ...base.health, currentHp: 99, dead: false } }],
          ["conditions", { ...base, conditions: [] }],
          ["modifiers", { ...base, modifiers: [{ id: "p-mod", label: "Bonus", value: 50 }] }],
          ["resources", { ...base, resources: { ...base.resources, actionPoints: 9, fatigue: 0 } }],
          ["snapshotVersion", { ...base, snapshotVersion: 7 }],
          ["combat.engaged", { ...base, combat: { ...base.combat, engaged: true } }],
          ["combat.initiativeRoll", { ...base, combat: { ...base.combat, initiativeRoll: 20 } }],
          ["combat.stance", { ...base, combat: { ...base.combat, stance: "player-stance" } }],
          [
            "combat.currentDistanceBand",
            { ...base, combat: { ...base.combat, currentDistanceBand: "close" } },
          ],
          ...(["situationDb", "situationObSkill", "situationInitiative", "general"] as const).map(
            (bucket): [string, State] => [
              "combat.combatContext.modifierBuckets",
              {
                ...base,
                combat: {
                  ...base.combat,
                  combatContext: {
                    ...base.combat.combatContext,
                    modifierBuckets: {
                      ...base.combat.combatContext.modifierBuckets,
                      [bucket]: [{ id: `p-${bucket}`, scope: "save", value: 50 }],
                    },
                  },
                },
              },
            ],
          ),
        ];

        for (const [field, state] of cases) {
          const before = await stored(fixture.pcId);
          const response = await putState(fixture, fixture.playerCookie, fixture.pcId, {
            expectedParticipantRevision: mine.updatedAt,
            state,
          });

          expect(response.statusCode, `${field}: ${response.body}`).toBe(403);
          expect(response.json<{ code: string; fields: string[] }>()).toMatchObject({
            code: "participant_state_gm_only",
            fields: [field],
          });
          expectNoStoredValues(response.body, fixture);
          expect(await stored(fixture.pcId), field).toEqual(before);
        }
      });

      it("refuses a player save changing several GM-owned fields at once, naming every one", async () => {
        const fixture = await seed();
        const before = await stored(fixture.pcId);
        const mine = await received(fixture);
        const base = mine.state;

        const response = await putState(fixture, fixture.playerCookie, fixture.pcId, {
          expectedParticipantRevision: mine.updatedAt,
          state: {
            ...base,
            combat: {
              ...base.combat,
              combatContext: {
                ...base.combat.combatContext,
                modifierBuckets: {
                  general: [],
                  situationDb: [{ id: "p-db", scope: "save", value: 50 }],
                  situationInitiative: [{ id: "p-init", scope: "save", value: 40 }],
                  situationObSkill: [{ id: "p-ob", scope: "save", value: 60 }],
                },
              },
              declarationSubmittedByUserId: fixture.gm.id,
              engaged: true,
              initiativeRoll: 20,
              lastDeclarationNotes: "player note",
              stance: "player-stance",
            },
            conditions: [],
            health: {
              bleeding: 0,
              currentHp: 99,
              dead: false,
              maxHp: 99,
              unconscious: false,
              wounds: 0,
            },
            modifiers: [{ id: "p-mod", label: "Player bonus", value: 50 }],
            resources: { actionPoints: 9, fatigue: 0 },
            snapshotVersion: 7,
          },
        });

        expect(response.statusCode, response.body).toBe(403);
        expect(response.json<{ fields: string[] }>().fields).toEqual([
          "health",
          "conditions",
          "modifiers",
          "resources",
          "snapshotVersion",
          "combat.engaged",
          "combat.initiativeRoll",
          "combat.stance",
          "combat.combatContext.modifierBuckets",
        ]);
        expectNoStoredValues(response.body, fixture);
        expect(await stored(fixture.pcId)).toEqual(before);
      });

      it("refuses a change to combat effects with a coded 403", async () => {
        const fixture = await seed();
        const before = await stored(fixture.pcId);
        const mine = await received(fixture);

        const response = await putState(fixture, fixture.playerCookie, fixture.pcId, {
          expectedParticipantRevision: mine.updatedAt,
          state: { ...mine.state, combatEffects: { effects: [], events: [] } },
        });

        expect(response.statusCode, response.body).toBe(403);
        expect(response.json()).toEqual({
          code: "participant_combat_effects_gm_only",
          error: "Only GM users can edit combat effects.",
          fields: ["combatEffects"],
        });
        expect(await stored(fixture.pcId)).toEqual(before);
      });

      it("applies the received state with the player's declaration and selections, keeps every protected value, and attributes it to the player", async () => {
        const fixture = await seed();
        const before = await stored(fixture.pcId);
        const mine = await received(fixture);

        const response = await putState(fixture, fixture.playerCookie, fixture.pcId, {
          expectedParticipantRevision: mine.updatedAt,
          state: {
            ...mine.state,
            combat: {
              ...mine.state.combat,
              combatContext: { ...mine.state.combat.combatContext, parrySource: "shield" },
              // A client value is ignored: the server sets the attribution.
              declarationSubmittedByUserId: fixture.gm.id,
              lastDeclarationNotes: "I hold the door.",
            },
          },
        });

        expect(response.statusCode, response.body).toBe(200);
        const after = await stored(fixture.pcId);
        expect(after.state.combat.lastDeclarationNotes).toBe("I hold the door.");
        expect(after.state.combat.combatContext.parrySource).toBe("shield");
        expect(after.state.combat.declarationSubmittedByUserId).toBe(fixture.player.id);
        for (const key of [
          "health",
          "conditions",
          "modifiers",
          "resources",
          "snapshotVersion",
        ] as const) {
          expect(after.state[key], key).toEqual(before.state[key]);
        }
        expect(after.state.combat.combatContext.modifierBuckets).toEqual(
          before.state.combat.combatContext.modifierBuckets,
        );
        expect(JSON.stringify(after.state.combatEffects)).toBe(
          JSON.stringify(before.state.combatEffects),
        );
        expect(after.events).toBe(before.events + 1);
        const log = await prisma.scenarioEventLog.findFirstOrThrow({
          orderBy: { sequence: "desc" },
          where: { participantId: fixture.pcId },
        });
        expect(log.actorUserId).toBe(fixture.player.id);
        expect(provenanceOf(log.payloadJson)).toEqual({
          authority: "player",
          operation: "whole_state",
        });
        // The player response is the player-facing participant.
        expect(response.body).not.toContain("declarationSubmittedByUserId");
      });

      it("refuses a change to equipment or ammunition (no separate equipment write rule applies), writing nothing", async () => {
        const fixture = await seed();
        const before = await stored(fixture.pcId);
        const mine = await received(fixture);

        for (const [field, state] of [
          ["resources", { ...mine.state, resources: { ...mine.state.resources, ammo: 99 } }],
          [
            "equipment",
            { ...mine.state, equipment: { ...mine.state.equipment, readyItemIds: ["item-x"] } },
          ],
        ] as const) {
          const response = await putState(fixture, fixture.playerCookie, fixture.pcId, {
            expectedParticipantRevision: mine.updatedAt,
            state,
          });
          expect(response.statusCode, response.body).toBe(403);
          expect(response.json()).toMatchObject({
            code: "participant_state_gm_only",
            fields: [field],
          });
          expectNoStoredValues(response.body, fixture);
        }
        expect(await stored(fixture.pcId)).toEqual(before);
      });

      it("refuses a save without a revision (400) or with a stale one (409), carrying no participant", async () => {
        const fixture = await seed();
        const before = await stored(fixture.pcId);
        const mine = await received(fixture);

        const missing = await putState(fixture, fixture.playerCookie, fixture.pcId, {
          state: mine.state,
        });
        const stale = await putState(fixture, fixture.playerCookie, fixture.pcId, {
          expectedParticipantRevision: "2020-01-01T00:00:00.000Z",
          state: mine.state,
        });

        expect(missing.statusCode, missing.body).toBe(400);
        expect(missing.json<{ code: string }>().code).toBe("participant_state_revision_required");
        expect(stale.statusCode, stale.body).toBe(409);
        expect(stale.json<{ code: string }>().code).toBe("participant_state_changed");
        expect(stale.json()).not.toHaveProperty("participant");
        expectNoStoredValues(stale.body, fixture);
        expect(await stored(fixture.pcId)).toEqual(before);
      });
    });

    describe("GM whole-state save", () => {
      it("refuses an omitted, an emptied or a changed copy of the effects, keeping the 20-HP row and the accumulator", async () => {
        const fixture = await seed();
        const before = await stored(fixture.npcId);
        const read = await gmRead(fixture, fixture.npcId);
        const { combatEffects, ...withoutEffects } = read.state;
        const changed = structuredClone(combatEffects)!;
        delete changed.criticalBleedAccumulator;
        changed.effects = changed.effects.filter((effect) => effect.id !== "eff-dmg-1");

        for (const state of [
          withoutEffects,
          { ...read.state, combatEffects: { effects: [], events: [] } },
          { ...read.state, combatEffects: changed },
        ]) {
          const response = await putState(fixture, fixture.gmCookie, fixture.npcId, {
            expectedParticipantRevision: read.updatedAt,
            state,
          });
          expect(response.statusCode, response.body).toBe(409);
          expect(response.json()).toEqual({
            code: "participant_combat_effects_protected",
            error:
              "This save would change the combat effects. Edit effects in the effect editor; nothing was changed.",
            fields: ["combatEffects"],
          });
        }
        const after = await stored(fixture.npcId);
        expect(after).toEqual(before);
        expect(after.state.combatEffects!.effects.map((effect) => effect.id)).toEqual([
          "eff-dmg-1",
          "eff-bleed-1",
        ]);
        expect(after.state.combatEffects!.criticalBleedAccumulator).toEqual({
          lastProcessedRound: 2,
          remainder: { denominator: 10, numerator: 7 },
        });
      });

      it("applies a save with identical effects that changes another field; the effects stay byte-equal and the GM is the actor", async () => {
        const fixture = await seed();
        const before = await stored(fixture.npcId);
        const read = await gmRead(fixture, fixture.npcId);

        const response = await putState(fixture, fixture.gmCookie, fixture.npcId, {
          expectedParticipantRevision: read.updatedAt,
          state: {
            ...read.state,
            combat: { ...read.state.combat, lastDeclarationNotes: "gm-edit" },
          },
        });

        expect(response.statusCode, response.body).toBe(200);
        const after = await stored(fixture.npcId);
        expect(after.state.combat.lastDeclarationNotes).toBe("gm-edit");
        expect(after.state.combat.declarationSubmittedByUserId).toBe(fixture.gm.id);
        expect(JSON.stringify(after.state.combatEffects)).toBe(
          JSON.stringify(before.state.combatEffects),
        );
        const log = await prisma.scenarioEventLog.findFirstOrThrow({
          orderBy: { sequence: "desc" },
          where: { participantId: fixture.npcId },
        });
        expect(log.eventType).toBe("participant_state_updated");
        expect(log.actorUserId).toBe(fixture.gm.id);
        expect(provenanceOf(log.payloadJson)).toEqual({
          authority: "gm",
          operation: "whole_state",
        });
      });

      it("cannot undo a concurrent combatEffectsChange from a save built on an earlier read", async () => {
        const fixture = await seed();
        const s0 = await gmRead(fixture, fixture.npcId);
        const change = await putState(fixture, fixture.gmCookie, fixture.npcId, {
          combatEffectsChange: {
            effects: [
              {
                createdAt: NOW,
                damage: 4,
                effectGroup: "none",
                generalDamage: 0,
                id: "eff-dmg-2",
                sourceEventId: "evt-2",
                status: "active",
                targetParticipantId: fixture.npcId,
                type: "physical_damage",
                updatedAt: NOW,
              },
            ],
            event: {
              createdAt: NOW,
              description: "Second hit",
              id: "evt-2",
              sourceType: "combat_action",
              targetParticipantId: fixture.npcId,
            },
            kind: "save_effect",
          },
        });
        expect(change.statusCode, change.body).toBe(200);
        const mid = await stored(fixture.npcId);

        // The stale revision is refused, and the GM gets the current participant to refresh from.
        const stale = await putState(fixture, fixture.gmCookie, fixture.npcId, {
          expectedParticipantRevision: s0.updatedAt,
          state: s0.state,
        });
        expect(stale.statusCode, stale.body).toBe(409);
        expect(stale.json<{ code: string; participant: { updatedAt: string } }>()).toMatchObject({
          code: "participant_state_changed",
          participant: { updatedAt: mid.updatedAt },
        });
        // Even naming the current revision, the stale effects copy is refused.
        const rewound = await putState(fixture, fixture.gmCookie, fixture.npcId, {
          expectedParticipantRevision: mid.updatedAt,
          state: s0.state,
        });
        expect(rewound.statusCode, rewound.body).toBe(409);
        expect(rewound.json<{ code: string }>().code).toBe("participant_combat_effects_protected");

        const after = await stored(fixture.npcId);
        expect(after).toEqual(mid);
        expect(after.state.combatEffects!.effects.map((effect) => effect.id)).toContain(
          "eff-dmg-2",
        );
      });

      it("refuses a save that names no revision", async () => {
        const fixture = await seed();
        const before = await stored(fixture.npcId);
        const read = await gmRead(fixture, fixture.npcId);

        const response = await putState(fixture, fixture.gmCookie, fixture.npcId, {
          state: read.state,
        });

        expect(response.statusCode, response.body).toBe(400);
        expect(response.json<{ code: string }>().code).toBe("participant_state_revision_required");
        expect(await stored(fixture.npcId)).toEqual(before);
      });

      it("still edits effects through combatEffectsChange, attributed to the GM", async () => {
        const fixture = await seed();
        const read = await gmRead(fixture, fixture.npcId);
        const damage = read.state.combatEffects!.effects.find(
          (effect) => effect.id === "eff-dmg-1",
        );
        const event = read.state.combatEffects!.events[0];

        const response = await putState(fixture, fixture.gmCookie, fixture.npcId, {
          combatEffectsChange: {
            effects: [{ ...damage, damage: 12 }],
            event,
            kind: "save_effect",
            previousEffect: damage,
            previousEvent: event,
          },
        });

        expect(response.statusCode, response.body).toBe(200);
        const after = await stored(fixture.npcId);
        expect(
          after.state.combatEffects!.effects.find((effect) => effect.id === "eff-dmg-1")!.damage,
        ).toBe(12);
        expect(after.state.combatEffects!.criticalBleedAccumulator).toEqual(
          read.state.combatEffects!.criticalBleedAccumulator,
        );
        const log = await prisma.scenarioEventLog.findFirstOrThrow({
          orderBy: { sequence: "desc" },
          where: { participantId: fixture.npcId },
        });
        expect(log.actorUserId).toBe(fixture.gm.id);
        expect(provenanceOf(log.payloadJson)).toEqual({
          authority: "gm",
          operation: "derived_update",
        });
      });
    });

    /**
     * A stale replacement racing a `combatEffectsChange`, made deterministic.
     *
     * The test holds the participant's row lock in its own transaction (the barrier). The real
     * `combatEffectsChange` request is sent and observed waiting on that lock; then the stale
     * replacement is sent and observed waiting too, so anything it reads before the row lock is read
     * while the change is still uncommitted. Releasing the barrier lets PostgreSQL grant the row lock
     * in arrival order: the change commits first, and only then does the stale writer read the row
     * under its own lock. A writer that decided from an earlier read rather than the locked row
     * would drop the committed effect here; the correct one cannot.
     */
    describe("a stale replacement racing a combatEffectsChange (row-lock barrier)", () => {
      const secondHit = (targetParticipantId: string) => ({
        combatEffectsChange: {
          effects: [
            {
              createdAt: NOW,
              damage: 4,
              effectGroup: "none",
              generalDamage: 0,
              id: "eff-dmg-2",
              sourceEventId: "evt-2",
              status: "active",
              targetParticipantId,
              type: "physical_damage",
              updatedAt: NOW,
            },
          ],
          event: {
            createdAt: NOW,
            description: "Second hit",
            id: "evt-2",
            sourceType: "combat_action",
            targetParticipantId,
          },
          kind: "save_effect",
        },
      });

      /** Sessions of this database currently waiting on a lock. */
      async function lockWaiters(): Promise<number> {
        const [row] = await prisma.$queryRaw<Array<{ waiting: number }>>`
          SELECT count(*)::int AS waiting FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`;
        return row?.waiting ?? 0;
      }

      async function untilLockWaiters(count: number) {
        const deadline = Date.now() + 15_000;
        while ((await lockWaiters()) < count) {
          if (Date.now() > deadline) throw new Error(`fewer than ${count} lock waiters`);
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      }

      /**
       * Holds the participant's row lock until `release()`; `change` and then `stale` are started
       * while it is held, each only once the previous one waits on the lock.
       */
      async function raceBehindRowLock<C, S>(input: {
        change: () => Promise<C>;
        participantId: string;
        stale: () => Promise<S>;
      }): Promise<{ change: C; stale: S }> {
        let release!: () => void;
        const released = new Promise<void>((resolve) => (release = resolve));
        let held!: () => void;
        const holding = new Promise<void>((resolve) => (held = resolve));
        const barrier = prisma.$transaction(
          async (transaction) => {
            await transaction.$queryRaw`SELECT "id" FROM "ScenarioParticipant" WHERE "id" = ${input.participantId} FOR UPDATE`;
            held();
            await released;
          },
          { maxWait: 15_000, timeout: 60_000 },
        );
        try {
          await holding;
          const baseline = await lockWaiters();
          const change = Promise.resolve().then(input.change);
          await untilLockWaiters(baseline + 1);
          const stale = Promise.resolve().then(input.stale);
          await untilLockWaiters(baseline + 2);
          release();
          await barrier;
          return { change: await change, stale: await stale };
        } finally {
          release();
          await barrier.catch(() => undefined);
        }
      }

      it("the GM's stale whole-state PUT cannot drop an effect committed while it waited", async () => {
        const fixture = await seed();
        const s0 = await gmRead(fixture, fixture.npcId);

        const { change, stale } = await raceBehindRowLock({
          change: () =>
            putState(fixture, fixture.gmCookie, fixture.npcId, secondHit(fixture.npcId)),
          participantId: fixture.npcId,
          stale: () =>
            putState(fixture, fixture.gmCookie, fixture.npcId, {
              expectedParticipantRevision: s0.updatedAt,
              state: s0.state,
            }),
        });

        expect(change.statusCode, change.body).toBe(200);
        expect(stale.statusCode, stale.body).toBe(409);
        expect(stale.json<{ code: string }>().code).toBe("participant_state_changed");
        const after = await stored(fixture.npcId);
        expect(after.state.combatEffects!.effects.map((effect) => effect.id)).toEqual([
          "eff-dmg-1",
          "eff-bleed-1",
          "eff-dmg-2",
        ]);
        expect(after.state.combatEffects!.events.map((event) => event.id)).toEqual([
          "evt-1",
          "evt-2",
        ]);
      });

      it("the system writer's replacement from an earlier read keeps an effect committed while it waited", async () => {
        const fixture = await seed();
        const s0 = await stored(fixture.npcId);

        const { change } = await raceBehindRowLock({
          change: () =>
            putState(fixture, fixture.gmCookie, fixture.npcId, secondHit(fixture.npcId)),
          participantId: fixture.npcId,
          stale: () =>
            new EncounterService().updateScenarioParticipantState({
              participantId: fixture.npcId,
              scenarioId: fixture.scenario.id,
              state: scenarioParticipantStateSchema.parse(s0.state),
              writer: { authority: "system" },
            }),
        });

        expect(change.statusCode, change.body).toBe(200);
        const after = await stored(fixture.npcId);
        expect(after.state.combatEffects!.effects.map((effect) => effect.id)).toEqual([
          "eff-dmg-1",
          "eff-bleed-1",
          "eff-dmg-2",
        ]);
        expect(after.state.combatEffects!.events.map((event) => event.id)).toEqual([
          "evt-1",
          "evt-2",
        ]);
        expect(after.state.combatEffects!.criticalBleedAccumulator).toEqual(
          s0.state.combatEffects!.criticalBleedAccumulator,
        );
      });
    });

    describe("audit actor and provenance", () => {
      it("records no actor for a system writer, and keeps the stored effects", async () => {
        const fixture = await seed();
        const before = await stored(fixture.npcId);
        const { combatEffects: _omitted, ...withoutEffects } = before.state;

        await new EncounterService().updateScenarioParticipantState({
          participantId: fixture.npcId,
          scenarioId: fixture.scenario.id,
          state: scenarioParticipantStateSchema.parse(withoutEffects),
          writer: { authority: "system" },
        });

        const after = await stored(fixture.npcId);
        expect(JSON.stringify(after.state.combatEffects)).toBe(
          JSON.stringify(before.state.combatEffects),
        );
        const log = await prisma.scenarioEventLog.findFirstOrThrow({
          orderBy: { sequence: "desc" },
          where: { participantId: fixture.npcId },
        });
        expect(log.actorUserId).toBeNull();
        expect(provenanceOf(log.payloadJson)).toEqual({
          authority: "system",
          operation: "whole_state",
        });
      });

      it("records the adding user on participant_added for a GM add and a player's self-add", async () => {
        const fixture = await seed();
        const gmAdded = await prisma.scenarioEventLog.findFirstOrThrow({
          where: { eventType: "participant_added", participantId: fixture.pcId },
        });
        expect(gmAdded.actorUserId).toBe(fixture.gm.id);
        expect(provenanceOf(gmAdded.payloadJson)).toEqual({ addPath: "gm_add" });

        const secondPlayer = await createTestUser(prisma, { displayName: "State Joiner" });
        const joiner = await createTestCharacter(prisma, secondPlayer.id, { name: "State Joiner" });
        await prisma.campaignRosterEntry.create({
          data: {
            campaignId: fixture.campaign.id,
            category: "pc",
            sourceId: joiner.id,
            sourceType: "character",
          },
        });
        const joined = await request(
          "POST",
          await sessionCookie(secondPlayer.id),
          `/scenarios/${fixture.scenario.id}/participants/character`,
          { characterId: joiner.id },
        );
        expect(joined.statusCode, joined.body).toBe(200);
        const joinedLog = await prisma.scenarioEventLog.findFirstOrThrow({
          where: {
            eventType: "participant_added",
            participantId: joined.json<{ participant: { id: string } }>().participant.id,
          },
        });
        expect(joinedLog.actorUserId).toBe(secondPlayer.id);
        expect(provenanceOf(joinedLog.payloadJson)).toEqual({
          addPath: "player_join",
        });
      });
    });
  });
}
