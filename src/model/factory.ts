import type {
  ConverterData,
  DrainData,
  EndData,
  GateData,
  LoopNode,
  NodeKind,
  ParameterData,
  PoolData,
  RegisterData,
  SourceData,
} from './types'

let seq = 0

/** Short, collision-resistant id with a readable prefix. */
export function nextId(prefix = 'n'): string {
  seq += 1
  return `${prefix}_${Date.now().toString(36)}_${seq.toString(36)}`
}

/** #795 — run a DRY RUN that makes ids it will throw away (the Import review
 *  building what the Import would add, to measure the record it would write),
 *  then hand the sequence back as it was: the real commit then numbers its ids
 *  from the same place, so the measured record and the written one have ids of
 *  the same length. The ids made inside `fn` must never be stored. */
export function withIdsUnconsumed<T>(fn: () => T): T {
  const before = seq
  try {
    return fn()
  } finally {
    seq = before
  }
}

type DataByKind = {
  pool: PoolData
  source: SourceData
  drain: DrainData
  gate: GateData
  converter: ConverterData
  end: EndData
  parameter: ParameterData
  register: RegisterData
}

/** Starting data for a freshly dropped node of each kind. */
export function defaultData<K extends NodeKind>(kind: K): DataByKind[K] {
  const map: { [P in NodeKind]: DataByKind[P] } = {
    pool: {
      kind: 'pool',
      label: 'Pool',
      activation: 'passive',
      initial: 0,
      capacity: null,
      mode: 'pullAny',
    },
    source: { kind: 'source', label: 'Source', activation: 'automatic', mode: 'pushAny' },
    drain: { kind: 'drain', label: 'Drain', activation: 'automatic', mode: 'pullAny' },
    gate: { kind: 'gate', label: 'Gate', activation: 'automatic', distribution: 'deterministic' },
    converter: { kind: 'converter', label: 'Converter', activation: 'automatic', mode: 'pullAny' },
    end: { kind: 'end', label: 'End', activation: 'automatic' },
    // loop-model/1 — `value` default 0 (§M1.1); `expr` default "0" (§M2).
    parameter: { kind: 'parameter', label: 'Parameter', value: 0 },
    register: { kind: 'register', label: 'Register', expr: '0' },
  }
  return map[kind]
}

export function createNode(
  kind: NodeKind,
  position: { x: number; y: number },
  /** the resolved display label (docs/localization.md §L3.4a — locale-aware,
   *  de-duplicated by the caller). Omitted ⇒ the English `defaultData` label,
   *  for fixtures / tests / any non-UI caller. */
  label?: string,
): LoopNode {
  const data = defaultData(kind)
  return {
    id: nextId(kind),
    type: kind,
    position,
    data: label != null ? ({ ...data, label } as typeof data) : data,
  }
}
