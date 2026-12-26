import {
  maskPlayerForClub,
  type MaskedPlayerView,
  type Player,
  type WorldSnapshot,
} from '@fm-web/engine';

export type ApiPlayerView = Omit<
  Player,
  'technical' | 'mental' | 'physical' | 'goalkeeping' | 'hidden'
> & {
  technical?: Player['technical'];
  mental?: Player['mental'];
  physical?: Player['physical'];
  goalkeeping?: Player['goalkeeping'];
  hidden?: Player['hidden'];
  scouting: MaskedPlayerView;
};

/**
 * Applies strict server-side fog-of-war masking to a player for `observerClubId`.
 * When masked (`!revealAttributes && knowledge < 90%`), exact attribute groups and
 * hidden ratings (`ca`, `pa`, `consistency`, `importantMatches`, `injuryProneness`)
 * are OMITTED from the returned JSON object so they can never leak over the wire.
 */
export function stripAndMaskPlayerForApi(
  world: WorldSnapshot,
  observerClubId: string,
  player: Player,
): ApiPlayerView {
  const scouting = maskPlayerForClub(world, observerClubId, player);
  if (!scouting.isMasked) {
    return {
      ...player,
      scouting,
    };
  }
  const {
    technical: _t,
    mental: _m,
    physical: _p,
    goalkeeping: _g,
    hidden: _h,
    ...publicFields
  } = player;
  return {
    ...publicFields,
    scouting,
  };
}
