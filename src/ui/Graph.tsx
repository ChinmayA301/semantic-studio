import { useEffect, useMemo } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  Handle,
  Position,
  MarkerType,
  useNodesState,
  useUpdateNodeInternals,
  type Connection,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import { Braces, GitBranch, Sparkles, ShieldCheck, ExternalLink } from 'lucide-react';
import '@xyflow/react/dist/style.css';
import type { Program, Block, Trace } from '../core/types';
import { impact } from '../core/analysis';
export type ZoomLevel = 'System' | 'Blocks' | 'Contract';
const icons = {
  function: Braces,
  decision: GitBranch,
  model: Sparkles,
  constraint: ShieldCheck,
  effect: ExternalLink,
};
function SemanticNode({ id, data, selected }: NodeProps) {
  const b = data.block as Block,
    level = data.level as ZoomLevel,
    Icon = icons[b.kind];
  const update = useUpdateNodeInternals();
  useEffect(() => {
    update(id);
  }, [id, level, b.inputs, b.outputs, update]);
  return (
    <div
      className={`semantic-node ${b.kind} ${selected ? 'selected' : ''} ${data.affected ? 'affected' : ''} ${data.execution ?? ''}`}
    >
      <div className="node-kind">
        <span>
          <Icon size={13} />
          {b.kind}
        </span>
        <span>v{b.version}</span>
      </div>
      <strong>{b.name}</strong>
      {level === 'Contract' ? (
        <div className="ports">
          {Object.entries(b.inputs).map(([k, p], i) => (
            <div className="port" key={k}>
              <Handle type="target" position={Position.Left} id={k} style={{ top: 83 + i * 24 }} />
              <code>{k}</code>
              <span>
                {p.type}
                {p.nullable ? '?' : ''}
              </span>
            </div>
          ))}
          {Object.entries(b.outputs).map(([k, p], i) => (
            <div className="port output" key={k}>
              <code>{k}</code>
              <span>{p.type}</span>
              <Handle
                type="source"
                position={Position.Right}
                id={k}
                style={{ top: 83 + (Object.keys(b.inputs).length + i) * 24 }}
              />
            </div>
          ))}
          {b.kind === 'decision' && (
            <p className="node-condition">{b.config.rules.find((r) => r.when)?.when}</p>
          )}
          {b.kind === 'constraint' && <code className="node-condition">{b.config.predicate}</code>}
          <p className="node-constraints">
            {b.constraints.length} constraints · {data.tests as string}
          </p>
        </div>
      ) : (
        <>
          <div className="node-summary">
            {Object.keys(b.inputs).join(', ') || 'Invariant'}
            <span className="arrow">↓</span>
            {Object.keys(b.outputs).join(', ') || 'applies across blocks'}
          </div>
          <Handle type="target" position={Position.Left} id="in" isConnectable={false} />
          <Handle type="source" position={Position.Right} id="out" isConnectable={false} />
          <div className="node-footer">
            <span className={`status-dot ${data.failing ? 'bad' : ''}`} />
            {data.tests as string}
            <span>
              {b.kind === 'model' ? 'MOCK' : b.kind === 'effect' ? 'SIMULATED' : 'DETERMINISTIC'}
            </span>
          </div>
        </>
      )}
    </div>
  );
}
function GroupNode({ data }: NodeProps) {
  return (
    <div className="group-node">
      <span className="group-mark" />
      <strong>{data.label as string}</strong>
      <p>{data.count as number} semantic blocks</p>
      <Handle type="target" position={Position.Left} id="in" />
      <Handle type="source" position={Position.Right} id="out" />
    </div>
  );
}
const nodeTypes = { semantic: SemanticNode, capability: GroupNode };
type Props = {
  program: Program;
  selected: string;
  onSelect: (id: string) => void;
  level: ZoomLevel;
  onLevel: (level: ZoomLevel) => void;
  trace: Trace | null;
  activeIndex: number;
  onChange: (p: Program) => void;
  onConnect: (c: Connection) => void;
  testCounts: Record<string, { passed: number; total: number }>;
};
export function Graph({
  program,
  selected,
  onSelect,
  level,
  onLevel,
  trace,
  activeIndex,
  onChange,
  onConnect,
  testCounts,
}: Props) {
  const radius = useMemo(() => impact(program, selected), [program, selected]);
  const projected = useMemo<Node[]>(() => {
    if (level === 'System')
      return [...new Set(program.blocks.map((b) => b.group))].map((g, i) => ({
        id: `group_${i}`,
        type: 'capability',
        position: { x: 90 + (i % 2) * 340, y: 90 + Math.floor(i / 2) * 180 },
        data: { label: g, count: program.blocks.filter((b) => b.group === g).length },
      }));
    return program.blocks.map((b, i) => {
      const event = trace?.events
          .slice(0, activeIndex + 1)
          .filter((e) => e.blockId === b.id)
          .at(-1),
        counts = testCounts[b.id] ?? { passed: 0, total: 0 };
      return {
        id: b.id,
        type: 'semantic',
        position: b.position ?? { x: 100 + (i % 2) * 310, y: 80 + Math.floor(i / 2) * 250 },
        selected: b.id === selected,
        data: {
          block: b,
          level,
          affected: radius.downstream.includes(b.id),
          execution: event?.status,
          tests: counts.total ? `${counts.passed}/${counts.total} tests` : 'No tests',
          failing: counts.passed < counts.total,
        },
      };
    });
  }, [program, selected, level, trace, activeIndex, radius, testCounts]);
  const [nodes, setNodes, onNodesChange] = useNodesState(projected);
  useEffect(() => {
    setNodes(projected);
  }, [projected, setNodes]);
  const edges = useMemo(() => {
    if (level === 'System') {
      const groups = [...new Set(program.blocks.map((b) => b.group))],
        seen = new Set<string>();
      return program.edges.flatMap((e) => {
        const a = program.blocks.find((b) => b.id === e.from.block)?.group,
          b = program.blocks.find((b) => b.id === e.to.block)?.group;
        if (!a || !b || a === b || seen.has(`${a}|${b}`)) return [];
        seen.add(`${a}|${b}`);
        return [
          {
            id: e.id,
            source: `group_${groups.indexOf(a)}`,
            target: `group_${groups.indexOf(b)}`,
            sourceHandle: 'out',
            targetHandle: 'in',
            type: 'smoothstep',
            markerEnd: { type: MarkerType.ArrowClosed },
          },
        ];
      });
    }
    return program.edges.map((e) => ({
      id: e.id,
      source: e.from.block,
      target: e.to.block,
      sourceHandle: level === 'Contract' ? e.from.output : 'out',
      targetHandle: level === 'Contract' ? e.to.input : 'in',
      type: 'smoothstep',
      markerEnd: { type: MarkerType.ArrowClosed },
      style: {
        stroke: radius.downstream.includes(e.to.block) ? '#a5a4df' : '#aeb5c3',
        strokeWidth: 1.4,
      },
    }));
  }, [program, level, radius]);
  return (
    <div className="graph-shell">
      <div className="graph-controls">
        <div className="segmented" aria-label="Semantic zoom">
          {(['System', 'Blocks', 'Contract'] as ZoomLevel[]).map((l) => (
            <button key={l} className={level === l ? 'active' : ''} onClick={() => onLevel(l)}>
              {l}
            </button>
          ))}
        </div>
        <span>
          {level === 'Contract'
            ? 'Drag typed ports to connect'
            : level === 'System'
              ? 'Double-click a group to inspect blocks'
              : 'Select a block to inspect its meaning'}
        </span>
      </div>
      <ReactFlow
        key={`${program.id}_${level}`}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onNodeClick={(_, n) => {
          if (level !== 'System') onSelect(n.id);
        }}
        onNodeDoubleClick={() => {
          if (level === 'System') onLevel('Blocks');
        }}
        onNodeDragStop={(_, node) => {
          if (level === 'System') return;
          const p = structuredClone(program);
          p.blocks.find((b) => b.id === node.id)!.position = node.position;
          onChange(p);
        }}
        onConnect={onConnect}
        onEdgesDelete={(deleted) => {
          const p = structuredClone(program);
          p.edges = p.edges.filter((e) => !deleted.some((d) => d.id === e.id));
          for (const e of deleted) {
            const old = program.edges.find((x) => x.id === e.id)!;
            const b = p.blocks.find((b) => b.id === old.to.block)!;
            if (p.inputs[old.to.input]) b.bindings[old.to.input] = old.to.input;
          }
          onChange(p);
        }}
        fitView
        fitViewOptions={{
          padding: 0.16,
          minZoom: level === 'System' ? 0.3 : 0.65,
          maxZoom: 0.85,
          nodes: level !== 'System' && program.blocks.length > 4 ? [{ id: selected }] : undefined,
        }}
        minZoom={0.3}
        maxZoom={1.5}
        nodesDraggable={level !== 'System'}
        deleteKeyCode={['Backspace', 'Delete']}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={20} size={1} color="#d9dfe8" />
        <Controls showInteractive={false} />
      </ReactFlow>
      <div className="graph-legend">
        <span className="legend-selected" />
        Selected <span className="legend-affected" />
        Downstream impact <span className="legend-executed" />
        Executed
      </div>
    </div>
  );
}
