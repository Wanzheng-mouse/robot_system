// P0.3：抓取/放置三态校验。只有明确成功且归属于本次命令的证据才判 passed。
// 仿真证据只计仿真，不能作为真机成功率；真机无 DI/视觉复检时一律 unverified。

export const VERIFICATION_STATUSES = Object.freeze(['passed', 'failed', 'unverified']);

const unverified = (evidence, reason) => ({ verificationStatus: 'unverified', reason, evidence });
const failed = (evidence, reason) => ({ verificationStatus: 'failed', reason, evidence });

export function verifyMotion({
  stage, commandResult, state, mode, commandId = null, evidence = {}, expectedCommandIds = {}, expectedObject = null
} = {}) {
  if (!['grasp_verify', 'place_verify'].includes(stage)) {
    throw new Error(`未知校验阶段: ${stage}`);
  }
  const source = mode === 'sim' && state?.simulated ? 'sim' : 'controller';
  const records = [];
  const record = (kind, item) => {
    if (item) records.push({ source, kind, ...item });
  };

  if (!state?.connected || state?.estop) {
    record('state', { status: 'unverified', connected: Boolean(state?.connected), estop: Boolean(state?.estop) });
    return unverified(records, 'robot_state_unavailable');
  }

  const motionResult = commandResult || evidence.motionResult;
  if (!motionResult || typeof motionResult !== 'object') {
    record('command', { status: 'unverified', missing: true, expectedCommandId: expectedCommandIds.motion ?? null });
    return unverified(records, 'missing_command_result');
  }
  if (motionResult.error || motionResult.success !== true) {
    record('command', {
      status: 'failed', success: motionResult.success ?? null,
      detail: motionResult.error || motionResult.message, commandId: motionResult.commandId ?? null
    });
    return failed(records, 'command_failed');
  }
  if (expectedCommandIds.motion && motionResult.commandId !== expectedCommandIds.motion) {
    record('command', { status: 'unverified', reason: 'command_id_mismatch',
      commandId: motionResult.commandId ?? null, expectedCommandId: expectedCommandIds.motion });
    return unverified(records, 'command_id_mismatch');
  }
  record('command', { status: 'passed', success: true, commandId: motionResult.commandId ?? commandId ?? null });

  const motionDone = motionResult.motionDone === true || state.motionDone === true;
  record('state', { status: motionDone ? 'passed' : 'unverified', motionDone, commandId: motionResult.commandId ?? null });
  if (!motionDone) return unverified(records, 'motion_not_confirmed');

  const gripperResult = evidence.gripperResult;
  const expectedGripper = stage === 'grasp_verify' ? 'close' : 'open';
  if (!gripperResult || gripperResult.gripper !== expectedGripper || gripperResult.success !== true) {
    record('gripper', {
      status: 'unverified', expected: expectedGripper,
      actual: gripperResult?.gripper ?? null, success: gripperResult?.success ?? null
    });
    return unverified(records, 'gripper_state_not_confirmed');
  }
  if (expectedCommandIds.gripper && gripperResult.commandId !== expectedCommandIds.gripper) {
    record('gripper', { status: 'unverified', reason: 'command_id_mismatch',
      commandId: gripperResult.commandId ?? null, expectedCommandId: expectedCommandIds.gripper });
    return unverified(records, 'gripper_command_id_mismatch');
  }
  record('gripper', {
    status: 'passed', action: gripperResult.gripper,
    position: gripperResult.position ?? null, commandId: gripperResult.commandId ?? null
  });

  // 阶段 E：计划引用任务要求仿真对象附着/释放证据与同一 objectRef 匹配；
  // 闭合/打开命令成功但没有对象证据时不得判 passed（空抓/未释放必须暴露）。
  if (expectedObject) {
    const objectId = String(expectedObject);
    if (stage === 'grasp_verify') {
      const attachedObjectId = gripperResult.attachedObjectId ?? null;
      const matched = attachedObjectId === objectId;
      record('object_attach', {
        status: matched ? 'passed' : 'unverified', objectId,
        attachedObjectId,
        graspDistanceMm: gripperResult.graspDistanceMm ?? null,
        reason: gripperResult.objectEvidenceReason ?? null,
        commandId: gripperResult.commandId ?? null
      });
      if (!matched) {
        return unverified(records, gripperResult.objectEvidenceReason || 'object_attachment_not_confirmed');
      }
    } else {
      const releasedObjectId = gripperResult.releasedObjectId ?? null;
      const withinPlacementZone = gripperResult.withinPlacementZone === true;
      const matched = releasedObjectId === objectId && withinPlacementZone;
      record('object_release', {
        status: matched ? 'passed' : 'unverified', objectId,
        releasedObjectId,
        withinPlacementZone: gripperResult.withinPlacementZone ?? null,
        placementDistanceMm: gripperResult.placementDistanceMm ?? null,
        reason: gripperResult.objectEvidenceReason ?? null,
        commandId: gripperResult.commandId ?? null
      });
      if (!matched) {
        return unverified(records, releasedObjectId !== objectId
          ? 'object_release_not_confirmed' : 'object_not_in_placement_zone');
      }
    }
  }

  if (source !== 'sim') {
    records.push({ source: 'gripper', kind: 'di', status: 'unavailable' });
    records.push({ source: 'vision', kind: 'recheck', status: 'unavailable' });
    return unverified(records, 'real_sensor_evidence_unavailable');
  }
  return { verificationStatus: 'passed', reason: 'sim_evidence_confirmed', evidence: records };
}
