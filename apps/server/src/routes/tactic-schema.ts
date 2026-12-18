import { z } from 'zod';
import { POSITION_CODES } from '@fm-web/engine';

export const teamInstructionsSchema = z.object({
  passingDirectness: z.enum([
    'MUCH_SHORTER',
    'SHORTER',
    'STANDARD',
    'MORE_DIRECT',
    'MUCH_MORE_DIRECT',
  ]),
  tempo: z.enum(['MUCH_LOWER', 'LOWER', 'STANDARD', 'HIGHER', 'MUCH_HIGHER']),
  width: z.enum(['FAIRLY_NARROW', 'STANDARD', 'FAIRLY_WIDE', 'WIDE']),
  playOutOfDefence: z.boolean(),
  boxApproach: z.enum(['WORK_BALL_INTO_BOX', 'STANDARD', 'SHOOT_ON_SIGHT']),
  focusPlay: z.enum(['BALANCED', 'LEFT', 'MIDDLE', 'RIGHT', 'BOTH_FLANKS']),
  whenPossessionLost: z.enum(['COUNTER_PRESS', 'REGROUP', 'NEUTRAL']),
  whenPossessionWon: z.enum(['COUNTER', 'HOLD_SHAPE', 'NEUTRAL']),
  gkDistribution: z.enum(['SHORT_ROLL', 'DISTRIBUTE_QUICKLY', 'LONG_KICKS', 'BALANCED']),
  defensiveLine: z.enum(['MUCH_LOWER', 'LOWER', 'STANDARD', 'HIGHER', 'MUCH_HIGHER']),
  lineOfEngagement: z.enum(['LOWER', 'MID_BLOCK', 'HIGH_PRESS']),
  pressingIntensity: z.enum([
    'MUCH_LESS_OFTEN',
    'LESS_OFTEN',
    'STANDARD',
    'MORE_OFTEN',
    'MUCH_MORE_OFTEN',
  ]),
  preventShortGkDistribution: z.boolean(),
  tacklingIntensity: z.enum(['STAY_ON_FEET', 'STANDARD', 'GET_STUCK_IN']),
});

export const tacticSlotSchema = z.object({
  slotIndex: z.number().int().min(0).max(10),
  position: z.enum(POSITION_CODES),
  role: z.enum([
    'SWEEPER_KEEPER',
    'CENTRAL_DEFENDER',
    'BALL_PLAYING_DEFENDER',
    'WING_BACK',
    'INVERTED_FULL_BACK',
    'DEFENSIVE_MIDFIELDER',
    'DEEP_LYING_PLAYMAKER',
    'BOX_TO_BOX',
    'MEZZALA',
    'ATTACKING_MIDFIELDER',
    'WINGER',
    'INSIDE_FORWARD',
    'ADVANCED_FORWARD',
    'PRESSING_FORWARD',
  ]),
  duty: z.enum(['DEFEND', 'SUPPORT', 'ATTACK']),
  playerId: z.string().min(1).max(128),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  instructions: z
    .object({
      tackleHarder: z.boolean().optional(),
      shootMoreOften: z.boolean().optional(),
      dribbleMore: z.boolean().optional(),
      moreDirectPasses: z.boolean().optional(),
      markTighter: z.boolean().optional(),
    })
    .optional(),
});

export const updateTacticSchema = z.object({
  id: z.string().min(1).max(128).optional(),
  clubId: z.string().min(1).max(128).optional(),
  name: z.string().trim().min(1).max(80),
  formation: z.enum(['4-3-3', '4-2-3-1', '4-4-2', '3-5-2', '3-4-2-1', '5-3-2']),
  mentality: z.enum([
    'VERY_DEFENSIVE',
    'DEFENSIVE',
    'CAUTIOUS',
    'BALANCED',
    'POSITIVE',
    'ATTACKING',
    'VERY_ATTACKING',
  ]),
  instructions: teamInstructionsSchema,
  slots: z
    .array(tacticSlotSchema)
    .length(11)
    .superRefine((slots, ctx) => {
      const seenIndices = new Set<number>();
      let gkCount = 0;
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        if (seenIndices.has(slot.slotIndex)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [i, 'slotIndex'],
            message: `Duplicate slotIndex ${slot.slotIndex}; slots must have unique indices 0..10`,
          });
        }
        seenIndices.add(slot.slotIndex);
        if (slot.position === 'GK') {
          gkCount++;
        }
      }
      if (gkCount !== 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Tactic must contain exactly 1 GK slot (found ${gkCount})`,
        });
      }
    }),
  benchIds: z.array(z.string().min(1).max(128)).max(9),
  familiarity: z.number().min(0).max(100).optional(),
});
