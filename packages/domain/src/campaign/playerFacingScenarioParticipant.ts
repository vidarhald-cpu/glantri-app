import { z } from "zod";

import {
  combatEffectEventSchema,
  combatEffectSchema,
  combatEffectsStateSchema,
  type CombatEffect,
  type CombatEffectEvent,
  type CombatEffectsState,
} from "../encounter/combatEffects";
import { buildPlayerFacing, LEAF, playerFacingObject } from "../encounter/playerFacingSchema";
import { canonicalJsonKey } from "../content/catalogueSnapshotIntegrity";
import { revealableEquipmentState } from "../equipment/itemFacts";
import { armorComponentKey } from "../equipment/itemOverrides";
import { canonicalizeLegacyEquipmentSnapshotItems } from "../equipment/schemas";
import type { ArmorComponentProfile } from "../equipment/types";
import {
  scenarioCombatModifierEntrySchema,
  scenarioParticipantCombatContextSchema,
  scenarioParticipantSchema,
  scenarioParticipantSnapshotSchema,
  scenarioParticipantStateSchema,
  type ScenarioParticipant,
  type ScenarioParticipantCombatContext,
  type ScenarioParticipantState,
} from "./scenario";

/**
 * The player-facing Scenario participant, Forgejo issue #502 (privacy hardening, Tier 1).
 *
 * This is the participant a player receives about a participant they control. Every field is
 * enumerated by name below, following `scenarioPlayerVisibleParticipantSchema`, so adding a field to
 * `scenarioParticipantSchema` or to any structure enumerated here changes nothing a player can see.
 *
 * The structures that can carry GM-only or internal material are enumerated one level further
 * down and never carry it:
 *
 * - combat effects and combat-context modifier entries carry no `canonicalLifecycle` or
 *   `canonicalTransitions` (and therefore no `gmOverride` or `privateDiagnostic`). The canonical
 *   transition history is the GM correction record; the GM path keeps reading it from the stored
 *   participant;
 * - combat-effect events carry no `createdByUserId`, and the combat state carries no
 *   `declarationSubmittedByUserId` — actor identities are not player-facing, as every existing
 *   player projection already treats them;
 * - the captured equipment snapshot passes through `revealableEquipmentState`, the established
 *   sanitizer for a snapshot reaching its controlling player, after its legacy items are given the
 *   facts and notes their `specialProperties` became on the canonical item
 *   (`canonicalizeLegacyEquipmentSnapshotItems`). Legacy information the canonical item reveals to
 *   its holder is therefore kept; only what is not revealed is removed. Its import records are
 *   then removed as well (`withoutWorkbookImportProvenance`, #517 ruling E2), and an armor
 *   component a revealed override targets keeps its identity
 *   (`withArmorComponentIdentityOnlyWhereRevealed`).
 *
 * Sub-structures that carry none of that material reuse their canonical field schemas, as the
 * precedent does for the Character build and combat context.
 *
 * The shape is the stored participant's minus those fields, so it still satisfies
 * `scenarioParticipantSchema`, which the active combat mutation response validates its updated
 * participants against. The type is branded so a stored participant is not assignable to it.
 */
/**
 * A combat-context modifier entry and the combat context as the player-facing types carry them:
 * the player-facing Scenario participant's combat state and the round state's declarations. Both
 * are built with the Tier 3 construction kit (#517, `playerFacingSchema.ts`) because the round
 * state carries them in declarations: every field is a leaf reused from the canonical schema or a
 * player-facing schema, so a field added to the canonical entry or context is not carried by them.
 * Player output that does not use them is not covered: for example, a declaration event's open
 * `involvedOutcome` in the combat history gives the declaring player its phase contexts whole, a
 * field added to an entry or a context included (privacy Tier 4, #528).
 */
export const playerFacingCombatModifierEntrySchema = playerFacingObject(
  "PlayerFacingCombatModifierEntry",
  scenarioCombatModifierEntrySchema,
  {
    application: LEAF,
    combatWide: LEAF,
    durationRounds: LEAF,
    excludedRollPurposes: LEAF,
    expiresAtRound: LEAF,
    generated: LEAF,
    id: LEAF,
    imported: LEAF,
    notes: LEAF,
    readOnly: LEAF,
    resultGroupId: LEAF,
    resultGroupKind: LEAF,
    persistsAcrossEncounters: LEAF,
    scope: LEAF,
    sourceActionId: LEAF,
    sourceDuration: LEAF,
    sourceEncounterId: LEAF,
    sourceEffectId: LEAF,
    sourceOpportunityId: LEAF,
    sourcePhase: LEAF,
    sourceProcessId: LEAF,
    sourceProposalId: LEAF,
    sourceRoundNumber: LEAF,
    sourceRule: LEAF,
    sourceType: LEAF,
    provisional: LEAF,
    value: LEAF,
  },
);
export type PlayerFacingCombatModifierEntry = z.infer<typeof playerFacingCombatModifierEntrySchema>;

const combatContextShape = scenarioParticipantCombatContextSchema.shape;

const playerFacingCombatModifierBucketsSchema = playerFacingObject(
  "PlayerFacingCombatModifierBuckets",
  combatContextShape.modifierBuckets.removeDefault(),
  {
    general: z.array(playerFacingCombatModifierEntrySchema),
    situationDb: z.array(playerFacingCombatModifierEntrySchema),
    situationInitiative: z.array(playerFacingCombatModifierEntrySchema),
    situationObSkill: z.array(playerFacingCombatModifierEntrySchema),
  },
);

export const playerFacingCombatContextSchema = playerFacingObject(
  "PlayerFacingCombatContext",
  scenarioParticipantCombatContextSchema,
  {
    attackModeId: LEAF,
    incomingAttackSide: LEAF,
    mainHandParryDirection: LEAF,
    modifierBuckets: playerFacingCombatModifierBucketsSchema,
    offHandParryDirection: LEAF,
    parrySource: LEAF,
    selectedOpponentId: LEAF,
    targetLocation: LEAF,
    targetParticipantId: LEAF,
  },
);
export type PlayerFacingCombatContext = z.infer<typeof playerFacingCombatContextSchema>;

const combatEffectShape = combatEffectSchema.innerType().shape;

export const playerFacingCombatEffectSchema = z.object({
  checkRequired: combatEffectShape.checkRequired,
  checkSkillOrStat: combatEffectShape.checkSkillOrStat,
  combatWide: combatEffectShape.combatWide,
  criticalRuntime: combatEffectShape.criticalRuntime,
  combatModifierBucket: combatEffectShape.combatModifierBucket,
  createdInInitiativeGroupId: combatEffectShape.createdInInitiativeGroupId,
  createdAt: combatEffectShape.createdAt,
  damage: combatEffectShape.damage,
  description: combatEffectShape.description,
  duration: combatEffectShape.duration,
  excludedRollPurposes: combatEffectShape.excludedRollPurposes,
  effectGroup: combatEffectShape.effectGroup,
  effectiveAfterInitiativeGroupId: combatEffectShape.effectiveAfterInitiativeGroupId,
  expiresAtRound: combatEffectShape.expiresAtRound,
  generalDamage: combatEffectShape.generalDamage,
  id: combatEffectShape.id,
  initiativePhase: combatEffectShape.initiativePhase,
  initiativeValue: combatEffectShape.initiativeValue,
  location: combatEffectShape.location,
  modifierValue: combatEffectShape.modifierValue,
  bleedState: combatEffectShape.bleedState,
  roundNumber: combatEffectShape.roundNumber,
  sourceAttackResultId: combatEffectShape.sourceAttackResultId,
  sourceEventId: combatEffectShape.sourceEventId,
  sourceOpportunityId: combatEffectShape.sourceOpportunityId,
  status: combatEffectShape.status,
  targetParticipantId: combatEffectShape.targetParticipantId,
  type: combatEffectShape.type,
  updatedAt: combatEffectShape.updatedAt,
});
export type PlayerFacingCombatEffect = z.infer<typeof playerFacingCombatEffectSchema>;

const combatEffectEventShape = combatEffectEventSchema.shape;

export const playerFacingCombatEffectEventSchema = z.object({
  createdAt: combatEffectEventShape.createdAt,
  description: combatEffectEventShape.description,
  encounterId: combatEffectEventShape.encounterId,
  id: combatEffectEventShape.id,
  phase: combatEffectEventShape.phase,
  roundNumber: combatEffectEventShape.roundNumber,
  scenarioId: combatEffectEventShape.scenarioId,
  sourceActorId: combatEffectEventShape.sourceActorId,
  sourceLabel: combatEffectEventShape.sourceLabel,
  sourceType: combatEffectEventShape.sourceType,
  targetParticipantId: combatEffectEventShape.targetParticipantId,
});
export type PlayerFacingCombatEffectEvent = z.infer<typeof playerFacingCombatEffectEventSchema>;

export const playerFacingCombatEffectsStateSchema = z.object({
  criticalBleedAccumulator: combatEffectsStateSchema.removeDefault().shape.criticalBleedAccumulator,
  effects: z.array(playerFacingCombatEffectSchema),
  events: z.array(playerFacingCombatEffectEventSchema),
});
export type PlayerFacingCombatEffectsState = z.infer<typeof playerFacingCombatEffectsStateSchema>;

const participantStateShape = scenarioParticipantStateSchema.shape;
const participantCombatShape = participantStateShape.combat.shape;

export const playerFacingScenarioParticipantStateSchema = z.object({
  combat: z.object({
    combatContext: playerFacingCombatContextSchema,
    currentDistanceBand: participantCombatShape.currentDistanceBand,
    declarationSubmittedAt: participantCombatShape.declarationSubmittedAt,
    engaged: participantCombatShape.engaged,
    initiativeRoll: participantCombatShape.initiativeRoll,
    lastDeclaredActionId: participantCombatShape.lastDeclaredActionId,
    lastDeclaredEncounterId: participantCombatShape.lastDeclaredEncounterId,
    lastDeclaredMovementId: participantCombatShape.lastDeclaredMovementId,
    lastDeclaredRoundNumber: participantCombatShape.lastDeclaredRoundNumber,
    lastDeclaredSecondaryActionId: participantCombatShape.lastDeclaredSecondaryActionId,
    lastDeclarationNotes: participantCombatShape.lastDeclarationNotes,
    lastDeclarationIntent: participantCombatShape.lastDeclarationIntent,
    lastMovementIntent: participantCombatShape.lastMovementIntent,
    stance: participantCombatShape.stance,
  }),
  combatEffects: playerFacingCombatEffectsStateSchema.optional(),
  conditions: participantStateShape.conditions,
  equipment: participantStateShape.equipment,
  health: participantStateShape.health,
  modifiers: participantStateShape.modifiers,
  resources: participantStateShape.resources,
  snapshotVersion: participantStateShape.snapshotVersion,
});
export type PlayerFacingScenarioParticipantState = z.infer<
  typeof playerFacingScenarioParticipantStateSchema
>;

const snapshotShape = scenarioParticipantSnapshotSchema.shape;

export const playerFacingScenarioParticipantSnapshotSchema = z.object({
  build: snapshotShape.build,
  displayName: snapshotShape.displayName,
  equipmentProjection: snapshotShape.equipmentProjection,
  entity: snapshotShape.entity,
  equipmentState: snapshotShape.equipmentState,
  retainedCharacterRevision: snapshotShape.retainedCharacterRevision,
  sheetSummary: snapshotShape.sheetSummary,
  sourceUpdatedAt: snapshotShape.sourceUpdatedAt,
});

const participantShape = scenarioParticipantSchema.shape;

export const playerFacingScenarioParticipantSchema = z
  .object({
    characterId: participantShape.characterId,
    controlledByUserId: participantShape.controlledByUserId,
    createdAt: participantShape.createdAt,
    displayOrder: participantShape.displayOrder,
    entityId: participantShape.entityId,
    factionId: participantShape.factionId,
    id: participantShape.id,
    initiativeSlot: participantShape.initiativeSlot,
    isActive: participantShape.isActive,
    joinSource: participantShape.joinSource,
    position: participantShape.position,
    role: participantShape.role,
    roleTag: participantShape.roleTag,
    scenarioId: participantShape.scenarioId,
    snapshot: playerFacingScenarioParticipantSnapshotSchema,
    sourceType: participantShape.sourceType,
    state: playerFacingScenarioParticipantStateSchema,
    tacticalGroupId: participantShape.tacticalGroupId,
    updatedAt: participantShape.updatedAt,
    visibilityOverrides: participantShape.visibilityOverrides,
  })
  .brand<"PlayerFacingScenarioParticipant">();
export type PlayerFacingScenarioParticipant = z.infer<typeof playerFacingScenarioParticipantSchema>;

/** Builds a player combat context from named fields; modifier entries lose their lifecycle. */
export function buildPlayerFacingCombatContext(
  context: ScenarioParticipantCombatContext,
): PlayerFacingCombatContext {
  return buildPlayerFacing(playerFacingCombatContextSchema, context);
}

function buildPlayerFacingCombatEffect(effect: CombatEffect): PlayerFacingCombatEffect {
  return {
    checkRequired: effect.checkRequired,
    checkSkillOrStat: effect.checkSkillOrStat,
    combatWide: effect.combatWide,
    criticalRuntime: effect.criticalRuntime,
    combatModifierBucket: effect.combatModifierBucket,
    createdInInitiativeGroupId: effect.createdInInitiativeGroupId,
    createdAt: effect.createdAt,
    damage: effect.damage,
    description: effect.description,
    duration: effect.duration,
    excludedRollPurposes: effect.excludedRollPurposes,
    effectGroup: effect.effectGroup,
    effectiveAfterInitiativeGroupId: effect.effectiveAfterInitiativeGroupId,
    expiresAtRound: effect.expiresAtRound,
    generalDamage: effect.generalDamage,
    id: effect.id,
    initiativePhase: effect.initiativePhase,
    initiativeValue: effect.initiativeValue,
    location: effect.location,
    modifierValue: effect.modifierValue,
    bleedState: effect.bleedState,
    roundNumber: effect.roundNumber,
    sourceAttackResultId: effect.sourceAttackResultId,
    sourceEventId: effect.sourceEventId,
    sourceOpportunityId: effect.sourceOpportunityId,
    status: effect.status,
    targetParticipantId: effect.targetParticipantId,
    type: effect.type,
    updatedAt: effect.updatedAt,
  };
}

function buildPlayerFacingCombatEffectEvent(
  event: CombatEffectEvent,
): PlayerFacingCombatEffectEvent {
  return {
    createdAt: event.createdAt,
    description: event.description,
    encounterId: event.encounterId,
    id: event.id,
    phase: event.phase,
    roundNumber: event.roundNumber,
    scenarioId: event.scenarioId,
    sourceActorId: event.sourceActorId,
    sourceLabel: event.sourceLabel,
    sourceType: event.sourceType,
    targetParticipantId: event.targetParticipantId,
  };
}

function buildPlayerFacingCombatEffectsState(
  state: CombatEffectsState,
): PlayerFacingCombatEffectsState {
  return {
    criticalBleedAccumulator: state.criticalBleedAccumulator,
    effects: state.effects.map(buildPlayerFacingCombatEffect),
    events: state.events.map(buildPlayerFacingCombatEffectEvent),
  };
}

/**
 * Whether a field holds an import record (`Imported…SourceMetadata`), by name. The fields that hold
 * one today are all named `sourceMetadata` or end in `SourceMetadata`: `sourceMetadata` on weapon
 * templates and attack modes (`ImportedWeaponSourceMetadata`) and on armor templates and component
 * profiles (`ImportedArmorSourceMetadata`), a shield template's `offensiveSourceMetadata` and
 * `defensiveSourceMetadata` (`ImportedShieldSourceMetadata`), and a round-state attack's
 * `weaponModeSourceMetadata`. Tests pin exactly those carriers. A field named otherwise is not
 * matched: no test proves that every future provenance field will be named this way.
 *
 * Import provenance in other forms is handled where it is carried, not here: the missile
 * `weaponDmbRoll` (`ATTACK_RESULT_WORKBOOK_IMPORT_PROVENANCE_FIELDS`) and an armor component's
 * identity (`withArmorComponentIdentityOnlyWhereRevealed`).
 */
function isWorkbookImportProvenanceKey(key: string): boolean {
  return key === "sourceMetadata" || key.endsWith("SourceMetadata");
}

/**
 * A captured equipment snapshot without its import records, which are not player-facing (#517,
 * ruling E2): every field `isWorkbookImportProvenanceKey` names is removed, at any depth. Nothing
 * else is — a mode's `provenance` kind (`imported`, `manual` or `derived`) is kept, as are
 * rules-source citations and authored notes (ruling E2, Decision 3).
 */
export function withoutWorkbookImportProvenance(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(withoutWorkbookImportProvenance);
  }
  if (!value || typeof value !== "object") {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, entry]) =>
      isWorkbookImportProvenanceKey(key) ? [] : [[key, withoutWorkbookImportProvenance(entry)]],
    ),
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * The armor component identities (`componentKey`) the overrides in an equipment snapshot target,
 * counting only overrides revealed to the holder.
 */
function revealedArmorComponentKeys(equipmentState: unknown): ReadonlySet<string> {
  const items = isRecord(equipmentState) ? equipmentState.itemsById : undefined;
  if (!isRecord(items)) return new Set();
  return new Set(
    Object.values(items).flatMap((item) =>
      isRecord(item) && Array.isArray(item.mechanicalOverrides)
        ? item.mechanicalOverrides.flatMap((entry) =>
            isRecord(entry) &&
            entry.kind === "armor" &&
            entry.visibility === "revealed" &&
            typeof entry.componentKey === "string"
              ? [entry.componentKey]
              : [],
          )
        : [],
    ),
  );
}

/**
 * An equipment snapshot in which an armor template's component profile carries its identity
 * (`componentKey`, from `armorComponentKey`) exactly when an override revealed to the holder targets
 * it, and otherwise not at all (#517 F-A, rulings 2026-10-07).
 *
 * `withoutWorkbookImportProvenance` removes a component's `sourceMetadata`, which its identity is
 * derived from, so without this a revealed override would no longer find its component and the
 * effective template would not resolve. The identity is the same string the GM resolves and the
 * override stores: no stored key changes and no second key space exists. It is an opaque identifier
 * the player's override needs, not a source to show the player. Every other component carries
 * none, so the player receives no identity string that its revealed overrides do not already carry.
 */
function withArmorComponentIdentityOnlyWhereRevealed(equipmentState: unknown): unknown {
  const revealed = revealedArmorComponentKeys(equipmentState);
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(visit);
    if (!isRecord(value)) return value;
    const record = Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, visit(entry)]),
    );
    if (record.category !== "armor" || !Array.isArray(record.componentProfiles)) return record;
    return {
      ...record,
      componentProfiles: record.componentProfiles.map((component: unknown) => {
        if (!isRecord(component)) return component;
        const identity = armorComponentKey(component as unknown as ArmorComponentProfile);
        const { componentKey: _carriedIdentity, ...profile } = component;
        return revealed.has(identity) ? { ...profile, componentKey: identity } : profile;
      }),
    };
  };
  return visit(equipmentState);
}

/** The state a controlling player receives: `buildPlayerFacingScenarioParticipant`'s `state`. */
function buildPlayerFacingScenarioParticipantState(
  state: ScenarioParticipantState,
): PlayerFacingScenarioParticipantState {
  const { combat } = state;

  return {
    combat: {
      combatContext: buildPlayerFacingCombatContext(
        scenarioParticipantCombatContextSchema.parse(combat.combatContext ?? {}),
      ),
      currentDistanceBand: combat.currentDistanceBand,
      declarationSubmittedAt: combat.declarationSubmittedAt,
      engaged: combat.engaged,
      initiativeRoll: combat.initiativeRoll,
      lastDeclaredActionId: combat.lastDeclaredActionId,
      lastDeclaredEncounterId: combat.lastDeclaredEncounterId,
      lastDeclaredMovementId: combat.lastDeclaredMovementId,
      lastDeclaredRoundNumber: combat.lastDeclaredRoundNumber,
      lastDeclaredSecondaryActionId: combat.lastDeclaredSecondaryActionId,
      lastDeclarationNotes: combat.lastDeclarationNotes,
      lastDeclarationIntent: combat.lastDeclarationIntent,
      lastMovementIntent: combat.lastMovementIntent,
      stance: combat.stance,
    },
    combatEffects: state.combatEffects
      ? buildPlayerFacingCombatEffectsState(state.combatEffects)
      : undefined,
    conditions: state.conditions,
    equipment: state.equipment,
    health: state.health,
    modifiers: state.modifiers,
    resources: state.resources,
    snapshotVersion: state.snapshotVersion,
  };
}

/**
 * The additive projection of a participant for the player who controls it. Callers decide that
 * the viewer controls the participant; this function decides what such a viewer sees.
 */
export function buildPlayerFacingScenarioParticipant(
  participant: ScenarioParticipant,
): PlayerFacingScenarioParticipant {
  return playerFacingScenarioParticipantSchema.parse({
    characterId: participant.characterId,
    controlledByUserId: participant.controlledByUserId,
    createdAt: participant.createdAt,
    displayOrder: participant.displayOrder,
    entityId: participant.entityId,
    factionId: participant.factionId,
    id: participant.id,
    initiativeSlot: participant.initiativeSlot,
    isActive: participant.isActive,
    joinSource: participant.joinSource,
    position: participant.position,
    role: participant.role,
    roleTag: participant.roleTag,
    scenarioId: participant.scenarioId,
    snapshot: {
      build: participant.snapshot.build,
      displayName: participant.snapshot.displayName,
      equipmentProjection: participant.snapshot.equipmentProjection,
      entity: participant.snapshot.entity,
      equipmentState: withoutWorkbookImportProvenance(
        withArmorComponentIdentityOnlyWhereRevealed(
          revealableEquipmentState(
            canonicalizeLegacyEquipmentSnapshotItems(participant.snapshot.equipmentState),
          ),
        ),
      ),
      retainedCharacterRevision: participant.snapshot.retainedCharacterRevision,
      sheetSummary: participant.snapshot.sheetSummary,
      sourceUpdatedAt: participant.snapshot.sourceUpdatedAt,
    },
    sourceType: participant.sourceType,
    state: buildPlayerFacingScenarioParticipantState(participant.state),
    tacticalGroupId: participant.tacticalGroupId,
    updatedAt: participant.updatedAt,
    visibilityOverrides: participant.visibilityOverrides,
  });
}

/**
 * The write authority over a Scenario participant's state, for every
 * whole-state replacement (`PUT /scenarios/:scenarioId/participants/:participantId/state` and the
 * system writers). `EncounterService.updateScenarioParticipantState` calls
 * `resolveScenarioParticipantStateReplacement` inside the participant's row lock, with the
 * participant as stored under that lock, so what it compares with and keeps is never an earlier
 * read. A refusal aborts the write: nothing is stored and nothing is logged.
 *
 * - **Player**: only player-owned fields are taken from the submission — the declaration and intent
 *   fields and the combat-context selections. Every other field must equal the stored value or the
 *   value the player received (`buildPlayerFacingScenarioParticipant`); it is then kept as stored.
 *   A changed value is refused, never stored. Equipment and ammunition are protected the same way
 *   (this version has no separate equipment write rule). Attribution is set by the server.
 * - **GM**: the submitted combat effects (bleed accumulators included) must equal the stored ones.
 *   They change only through the explicit effects operation (`combatEffectsChange`), never through a
 *   whole-state save, so an omitted, emptied or stale copy is refused rather than dropped.
 * - **System**: never changes combat effects; the stored effects are kept.
 *
 * The GM and the player name the revision (`updatedAt`) the state was built from; a missing or
 * stale revision is refused, so a save never overwrites a later write.
 */

export type ScenarioParticipantStateWriteRefusalCode =
  | "participant_combat_effects_gm_only"
  | "participant_combat_effects_protected"
  | "participant_state_changed"
  | "participant_state_gm_only"
  | "participant_state_revision_required";

const REFUSAL_STATUS: Record<ScenarioParticipantStateWriteRefusalCode, 400 | 403 | 409> = {
  participant_combat_effects_gm_only: 403,
  participant_combat_effects_protected: 409,
  participant_state_changed: 409,
  participant_state_gm_only: 403,
  participant_state_revision_required: 400,
};

/**
 * A refused participant-state write. Its body carries the code, the message and, for a protected
 * field refusal, the field names only: never a stored value.
 */
export class ScenarioParticipantStateWriteRefusal extends Error {
  readonly code: ScenarioParticipantStateWriteRefusalCode;
  readonly fields: readonly string[] | undefined;
  readonly status: 400 | 403 | 409;

  constructor(
    code: ScenarioParticipantStateWriteRefusalCode,
    message: string,
    fields?: readonly string[],
  ) {
    super(message);
    this.name = "ScenarioParticipantStateWriteRefusal";
    this.code = code;
    this.fields = fields;
    this.status = REFUSAL_STATUS[code];
  }
}

/** The writer of a participant-state replacement, as `ParticipantStateWriter` in the database. */
export type ScenarioParticipantStateWriterAuthority =
  | { authority: "gm"; userId: string }
  | { authority: "player"; userId: string }
  | { authority: "system" };

/** The player-owned combat-context selections. */
const PLAYER_COMBAT_CONTEXT_SELECTION_KEYS = [
  "attackModeId",
  "incomingAttackSide",
  "mainHandParryDirection",
  "offHandParryDirection",
  "parrySource",
  "selectedOpponentId",
  "targetLocation",
  "targetParticipantId",
] as const satisfies readonly (keyof ScenarioParticipantCombatContext)[];

/** The player-owned declaration and intent fields: those the combat declaration writes. */
const PLAYER_DECLARATION_KEYS = [
  "declarationSubmittedAt",
  "lastDeclaredActionId",
  "lastDeclaredEncounterId",
  "lastDeclaredMovementId",
  "lastDeclaredRoundNumber",
  "lastDeclaredSecondaryActionId",
  "lastDeclarationIntent",
  "lastDeclarationNotes",
  "lastMovementIntent",
] as const satisfies readonly (keyof ScenarioParticipantState["combat"])[];

/** Field path -> how a refusal names it. Everything here is the GM's (or the rules'). */
const PLAYER_PROTECTED_FIELDS: ReadonlyArray<{
  label: string;
  path: string;
  read: (state: ScenarioParticipantState) => unknown;
}> = [
  { label: "health", path: "health", read: (state) => state.health },
  { label: "conditions", path: "conditions", read: (state) => state.conditions },
  { label: "modifiers", path: "modifiers", read: (state) => state.modifiers },
  // Ammunition included; this version has no separate equipment write rule.
  { label: "resources", path: "resources", read: (state) => state.resources },
  { label: "equipment", path: "equipment", read: (state) => state.equipment },
  { label: "snapshot version", path: "snapshotVersion", read: (state) => state.snapshotVersion },
  { label: "engagement", path: "combat.engaged", read: (state) => state.combat.engaged },
  {
    label: "initiative roll",
    path: "combat.initiativeRoll",
    read: (state) => state.combat.initiativeRoll,
  },
  { label: "stance", path: "combat.stance", read: (state) => state.combat.stance },
  {
    label: "distance band",
    path: "combat.currentDistanceBand",
    read: (state) => state.combat.currentDistanceBand,
  },
  {
    label: "situational modifiers",
    path: "combat.combatContext.modifierBuckets",
    read: (state) => state.combat.combatContext.modifierBuckets,
  },
];

const NO_COMBAT_EFFECTS = { effects: [], events: [] };

/** Key-order-independent identity; an absent key and an `undefined` one are the same. */
function sameValue(left: unknown, right: unknown): boolean {
  return canonicalJsonKey(left) === canonicalJsonKey(right);
}

function combatEffectsKey(combatEffects: CombatEffectsState | undefined): string {
  return canonicalJsonKey(combatEffectsStateSchema.parse(combatEffects ?? NO_COMBAT_EFFECTS));
}

/** The state the controlling player receives, in the stored shape (defaults applied). */
function receivedScenarioParticipantState(
  state: ScenarioParticipantState,
): ScenarioParticipantState {
  return scenarioParticipantStateSchema.parse(
    playerFacingScenarioParticipantStateSchema.parse(
      buildPlayerFacingScenarioParticipantState(state),
    ),
  );
}

/** `stored` with each of `keys` taken from `submitted`; a key absent from `submitted` is cleared. */
function withSubmittedKeys<T extends object, K extends keyof T>(
  stored: T,
  submitted: T,
  keys: readonly K[],
): T {
  const next = { ...stored };
  for (const key of keys) {
    if (submitted[key] === undefined) delete next[key];
    else next[key] = submitted[key];
  }
  return next;
}

function pickKeys<T extends object, K extends keyof T>(record: T, keys: readonly K[]) {
  return Object.fromEntries(keys.map((key) => [key, record[key]]));
}

/**
 * The declaration's attribution, set by the server and never taken from a submission: the
 * authenticated writer when anything the player owns changed, otherwise the stored attribution.
 */
function serverSetDeclarationAttribution(input: {
  actorUserId: string;
  combat: ScenarioParticipantState["combat"];
  currentState: ScenarioParticipantState;
  submittedState: ScenarioParticipantState;
}): ScenarioParticipantState["combat"] {
  const owned = (state: ScenarioParticipantState) => ({
    declaration: pickKeys(state.combat, PLAYER_DECLARATION_KEYS),
    selections: pickKeys(state.combat.combatContext, PLAYER_COMBAT_CONTEXT_SELECTION_KEYS),
  });
  const attribution = sameValue(owned(input.submittedState), owned(input.currentState))
    ? input.currentState.combat.declarationSubmittedByUserId
    : input.actorUserId;
  const { declarationSubmittedByUserId: _submitted, ...combat } = input.combat;

  return attribution === undefined
    ? combat
    : { ...combat, declarationSubmittedByUserId: attribution };
}

/**
 * The state to store when the player who controls a participant saves its whole state, decided
 * against the participant as stored under the write's row lock.
 *
 * @throws ScenarioParticipantStateWriteRefusal when a field the player does not own changed.
 */
export function mergePlayerSubmittedScenarioParticipantState(input: {
  /** The authenticated player; the declaration's attribution is set from it, never submitted. */
  actorUserId: string;
  currentState: ScenarioParticipantState;
  submittedState: ScenarioParticipantState;
}): ScenarioParticipantState {
  const { currentState, submittedState } = input;
  const receivedState = receivedScenarioParticipantState(currentState);

  const changed = PLAYER_PROTECTED_FIELDS.filter(
    ({ read }) =>
      !sameValue(read(submittedState), read(currentState)) &&
      !sameValue(read(submittedState), read(receivedState)),
  );

  if (changed.length > 0) {
    throw new ScenarioParticipantStateWriteRefusal(
      "participant_state_gm_only",
      `Only the GM can change ${changed.map(({ label }) => label).join(", ")}. Nothing was changed.`,
      changed.map(({ path }) => path),
    );
  }

  const submittedEffects = combatEffectsKey(submittedState.combatEffects);

  if (
    submittedEffects !== combatEffectsKey(currentState.combatEffects) &&
    submittedEffects !== combatEffectsKey(receivedState.combatEffects)
  ) {
    throw new ScenarioParticipantStateWriteRefusal(
      "participant_combat_effects_gm_only",
      "Only GM users can edit combat effects.",
      ["combatEffects"],
    );
  }

  return {
    ...currentState,
    combat: serverSetDeclarationAttribution({
      actorUserId: input.actorUserId,
      combat: {
        ...withSubmittedKeys(currentState.combat, submittedState.combat, PLAYER_DECLARATION_KEYS),
        combatContext: withSubmittedKeys(
          currentState.combat.combatContext,
          submittedState.combat.combatContext,
          PLAYER_COMBAT_CONTEXT_SELECTION_KEYS,
        ),
      },
      currentState,
      submittedState,
    }),
  };
}

/**
 * Decides one whole-state replacement of a participant against the participant as stored under
 * the write's row lock (`current`). Returns the state to store; the stored combat effects are
 * always kept.
 *
 * @throws ScenarioParticipantStateWriteRefusal and nothing may be written.
 */
export function resolveScenarioParticipantStateReplacement(input: {
  current: Pick<ScenarioParticipant, "state" | "updatedAt">;
  /** The participant `updatedAt` the GM's or player's state was built from. */
  expectedParticipantRevision?: string;
  submittedState: ScenarioParticipantState;
  writer: ScenarioParticipantStateWriterAuthority;
}): ScenarioParticipantState {
  const { current, writer } = input;
  const currentState = current.state;
  const submittedState = scenarioParticipantStateSchema.parse(input.submittedState);

  if (writer.authority === "system") {
    return { ...submittedState, combatEffects: currentState.combatEffects };
  }

  const expected = Date.parse(input.expectedParticipantRevision ?? "");

  if (!Number.isFinite(expected)) {
    throw new ScenarioParticipantStateWriteRefusal(
      "participant_state_revision_required",
      "This save does not name the version of the combatant it was made from. Reload it and save again; nothing was changed.",
    );
  }

  if (expected !== Date.parse(current.updatedAt)) {
    throw new ScenarioParticipantStateWriteRefusal(
      "participant_state_changed",
      "This combatant changed after it was loaded. Reload it and save again; nothing was changed.",
    );
  }

  if (writer.authority === "player") {
    return {
      ...mergePlayerSubmittedScenarioParticipantState({
        actorUserId: writer.userId,
        currentState,
        submittedState,
      }),
      combatEffects: currentState.combatEffects,
    };
  }

  if (
    combatEffectsKey(submittedState.combatEffects) !== combatEffectsKey(currentState.combatEffects)
  ) {
    throw new ScenarioParticipantStateWriteRefusal(
      "participant_combat_effects_protected",
      "This save would change the combat effects. Edit effects in the effect editor; nothing was changed.",
      ["combatEffects"],
    );
  }

  return {
    ...submittedState,
    combat: serverSetDeclarationAttribution({
      actorUserId: writer.userId,
      combat: submittedState.combat,
      currentState,
      submittedState,
    }),
    combatEffects: currentState.combatEffects,
  };
}
