export type Match3DCameraMode = 'broadcast' | 'tactical' | 'behind_goal' | 'ball_cam';

export const MATCH_3D_CAMERAS: ReadonlyArray<{ id: Match3DCameraMode; label: string }> = [
  { id: 'broadcast', label: 'Broadcast' },
  { id: 'tactical', label: 'Tactical' },
  { id: 'behind_goal', label: 'Behind Goal' },
  { id: 'ball_cam', label: 'Ball Cam' },
];
