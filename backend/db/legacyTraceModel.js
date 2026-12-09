import { TRACE_RULE_VERSION } from './algorithmRunModel.js';

// Maintenance only. No production reader uses this predicate after the cutover.
// Algorithm diagnostic logs without a result and all non-algorithm events are outside scope.
export const LEGACY_ALGORITHM_WHERE = `event_type = 'algorithm' AND algo_mode IS NOT NULL AND algo_mode != ''
  AND CASE WHEN json_valid(event_data)
    THEN COALESCE(CAST(json_extract(event_data, '$.algorithm_trace_version') AS INTEGER), 0)
    ELSE 0 END < ${TRACE_RULE_VERSION}`;
