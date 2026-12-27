import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PITCH_LENGTH, PITCH_WIDTH } from '@fm-web/engine';
import {
  MATCH_3D_CAMERAS,
  PitchCanvas3D,
  computeMatch3DCameraPose,
  toWorld3DCoords,
} from '../components/match/PitchCanvas3D.js';

describe('Stylized Broadcast 3D Match Preview', () => {
  it('maps engine pitch coordinates and elevation cleanly into centered Three.js world space', () => {
    const center = toWorld3DCoords(PITCH_LENGTH / 2, PITCH_WIDTH / 2, 2.5);
    expect(center.x).toBeCloseTo(0, 5);
    expect(center.y).toBeCloseTo(2.5, 5);
    expect(center.z).toBeCloseTo(0, 5);

    const negZ = toWorld3DCoords(0, 0, -1);
    expect(negZ.x).toBeCloseTo(-PITCH_LENGTH / 2, 5);
    expect(negZ.y).toBe(0);
    expect(negZ.z).toBeCloseTo(-PITCH_WIDTH / 2, 5);
  });

  it('computes distinct camera poses for Broadcast, Tactical, Behind Goal, and Ball Cam', () => {
    expect(MATCH_3D_CAMERAS.map((c) => c.id)).toEqual([
      'broadcast',
      'tactical',
      'behind_goal',
      'ball_cam',
    ]);

    const broadcast = computeMatch3DCameraPose('broadcast', 75, 40, 1.5);
    const tactical = computeMatch3DCameraPose('tactical', 75, 40, 1.5);
    const behindGoal = computeMatch3DCameraPose('behind_goal', 75, 40, 1.5);
    const ballCam = computeMatch3DCameraPose('ball_cam', 75, 40, 1.5);

    expect(tactical.position.y).toBeGreaterThan(broadcast.position.y);
    expect(Math.abs(behindGoal.position.x)).toBeGreaterThan(PITCH_LENGTH / 2);
    expect(ballCam.position.y).toBeLessThan(broadcast.position.y);
  });

  it('renders graceful WebGL fallback in headless jsdom without crashing', () => {
    render(
      <PitchCanvas3D
        latestFrame={null}
        homeClub={{ name: 'Chelsea', shortName: 'CHE', primaryColor: '#034694', secondaryColor: '#FFFFFF' }}
        awayClub={{ name: 'Arsenal', shortName: 'ARS', primaryColor: '#EF0107', secondaryColor: '#FFFFFF' }}
        events={[]}
        isPlaying={false}
        speed={1}
        highlightMode="key"
        phase="FIRST_HALF"
        cameraMode="broadcast"
      />,
    );
    expect(screen.getByTestId('pitch-3d-fallback')).toBeTruthy();
  });
});
