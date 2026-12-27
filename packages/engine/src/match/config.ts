/**
 * Data-driven tuning parameters for both the live 10Hz 22-agent match engine
 * and the fast background AI resolver. Every realism calibration knob lives here
 * so statistical tuning never requires rewriting simulation logic.
 */
export interface MatchEngineConfig {
  physics: {
    groundDragRate: number;
    airDragRate: number;
    bounceRestitution: number;
    rainGroundDragMult: number;
    rainAirDragMult: number;
    rainBounceMult: number;
    windAirDragMult: number;
  };
  live: {
    tempoCooldownBase: number;
    passBaseScore: number;
    passDistFitWeight: number;
    passLaneRiskPenalty: number;
    passErrorBase: number;
    passErrorSkillSpan: number;
    passErrorPressure: number;
    shootBaseScore: number;
    shootXgWeight: number;
    shootMaxDist: number;
    crossBaseScore: number;
    crossMinAttX: number;
    crossMinWideOffset: number;
    dribbleBaseScore: number;
    dribbleSpaceWeight: number;
    dribblePressurePenalty: number;
    holdBaseScore: number;
    offsideSafetyMarginNorm: number;
    defenderInterceptReach: number;
    receiverCollectReach: number;
    tackleRadius: number;
    tackleCooldownTicks: number;
    tackleAttemptBase: number;
    foulBaseProb: number;
    yellowCardBaseProb: number;
    cornerOnBlockedShotProb: number;
    cornerOnCrossDeflectProb: number;
    ownGoalCrossDeflectProb: number;
    shotBlockBaseProb: number;
  };
  resolver: {
    basePassPrecision: number;
    passAttemptsPerMinBase: number;
    shotBaseProbPerMin: number;
    attGapSlope: number;
    midGapSlope: number;
    homeAdvantageScale: number;
    foulBaseProbPerMin: number;
    yellowCardPerFoulProb: number;
    straightRedThreshold: number;
    baseOpenPlayCornerProbPerMin: number;
    cornerOnOffTargetProb: number;
    baseOffsideProbPerMin: number;
    ownGoalOnBoxShotProb: number;
  };
}

export const DEFAULT_MATCH_CONFIG: MatchEngineConfig = {
  physics: {
    groundDragRate: 1.45,
    airDragRate: 0.28,
    bounceRestitution: 0.55,
    rainGroundDragMult: 0.84,
    rainAirDragMult: 1.06,
    rainBounceMult: 0.9,
    windAirDragMult: 1.08,
  },
  live: {
    tempoCooldownBase: 54,
    passBaseScore: 0.9,
    passDistFitWeight: 0.5,
    passLaneRiskPenalty: 1.52,
    passErrorBase: 0.017,
    passErrorSkillSpan: 0.052,
    passErrorPressure: 0.036,
    shootBaseScore: 0.96,
    shootXgWeight: 3.15,
    shootMaxDist: 25,
    crossBaseScore: 1.28,
    crossMinAttX: 66,
    crossMinWideOffset: 12,
    dribbleBaseScore: 0.88,
    dribbleSpaceWeight: 0.84,
    dribblePressurePenalty: 0.92,
    holdBaseScore: 0.76,
    offsideSafetyMarginNorm: 0.056,
    defenderInterceptReach: 1.0,
    receiverCollectReach: 1.46,
    tackleRadius: 1.92,
    tackleCooldownTicks: 58,
    tackleAttemptBase: 0.0085,
    foulBaseProb: 0.22,
    yellowCardBaseProb: 0.172,
    cornerOnBlockedShotProb: 0.78,
    cornerOnCrossDeflectProb: 0.68,
    ownGoalCrossDeflectProb: 0.018,
    shotBlockBaseProb: 0.56,
  },
  resolver: {
    basePassPrecision: 0.802,
    passAttemptsPerMinBase: 9.2,
    shotBaseProbPerMin: 0.111,
    attGapSlope: 0.056,
    midGapSlope: 0.028,
    homeAdvantageScale: 1.15,
    foulBaseProbPerMin: 0.106,
    yellowCardPerFoulProb: 0.172,
    straightRedThreshold: 0.997,
    baseOpenPlayCornerProbPerMin: 0.027,
    cornerOnOffTargetProb: 0.26,
    baseOffsideProbPerMin: 0.018,
    ownGoalOnBoxShotProb: 0.02,
  },
};
