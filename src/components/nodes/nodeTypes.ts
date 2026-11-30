import type { NodeTypes } from '@xyflow/react'
import { ConverterNode, DrainNode, EndNode, GateNode, ParameterNode, PoolNode, RegisterNode, SourceNode } from './nodes'

// React Flow's node type map: a node's `type` → the component that draws it. A module of its own so that
// nodes.tsx exports only components (#712: a component file that also exports something else makes the dev
// server reload the whole page on an edit). One module-level object for the app's life: React Flow warns
// when the map handed to it changes identity.
export const nodeTypes: NodeTypes = {
  pool: PoolNode,
  source: SourceNode,
  drain: DrainNode,
  gate: GateNode,
  converter: ConverterNode,
  end: EndNode,
  parameter: ParameterNode,
  register: RegisterNode,
}
