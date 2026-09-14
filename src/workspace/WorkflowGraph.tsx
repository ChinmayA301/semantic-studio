import { useEffect, useMemo } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  Handle,
  Position,
  MarkerType,
  useNodesState,
  useReactFlow,
  Panel,
  type NodeProps,
  type Connection,
  type Node,
} from '@xyflow/react';
import {
  Bot,
  Braces,
  GitBranch,
  ShieldCheck,
  Plug,
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  LoaderCircle,
  CircleAlert,
} from 'lucide-react';
import '@xyflow/react/dist/style.css';
import type { Workflow, WorkflowStep, RunEvent } from './types';
import { dependencies } from './schema';
const icons = {
  model: Bot,
  function: Braces,
  decision: GitBranch,
  constraint: ShieldCheck,
  effect: Plug,
  input: ArrowDownToLine,
  output: ArrowUpFromLine,
};
function FlowNode({ data, selected }: NodeProps) {
  const kind = data.kind as keyof typeof icons,
    Icon = icons[kind],
    inputs = data.inputs as string[],
    outputs = data.outputs as string[];
  const status = data.status as string;
  return (
    <div className={`flow-node flow-${kind} ${selected ? 'is-selected' : ''} ${status}`}>
      <div className="flow-kind">
        <span>
          <Icon size={13} />
          {kind === 'model' ? 'Agent' : kind === 'effect' ? 'Connection' : kind}
        </span>
        {status === 'running' ? (
          <LoaderCircle size={13} className="spin" />
        ) : status === 'completed' ? (
          <Check size={13} />
        ) : status === 'failed' ? (
          <CircleAlert size={13} />
        ) : null}
      </div>
      <strong>{String(data.name)}</strong>
      <p>{String(data.detail)}</p>
      <div className="flow-port-columns">
        <div>
          {inputs.map((k) => (
            <div className="flow-port" key={k}>
              <Handle type="target" id={k} position={Position.Left} />
              <span>{k}</span>
            </div>
          ))}
        </div>
        <div>
          {outputs.map((k) => (
            <div className="flow-port out" key={k}>
              <span>{k === '$all' ? 'all data' : k}</span>
              <Handle type="source" id={k} position={Position.Right} />
            </div>
          ))}
        </div>
      </div>
      <div className="flow-node-foot">{status || String(data.footer)}</div>
    </div>
  );
}
const nodeTypes = { workflow: FlowNode };
export function WorkflowGraph({
  workflow,
  selected,
  onSelect,
  onConnect,
  onPosition,
  events,
  locked,
}: {
  workflow: Workflow;
  selected: string;
  onSelect: (id: string) => void;
  onConnect: (c: Connection) => void;
  onPosition: (id: string, p: { x: number; y: number }) => void;
  events: RunEvent[];
  locked: boolean;
}) {
  const projection = useMemo(() => {
    const depths: Record<string, number> = { input: 0 };
    for (let i = 0; i < workflow.steps.length; i++)
      for (const s of workflow.steps) {
        const deps = dependencies(s);
        if (deps.every((d) => depths[d] !== undefined))
          depths[s.id] = Math.max(0, ...deps.map((d) => depths[d])) + 1;
      }
    const rows: Record<number, number> = {};
    const statuses: Record<string, string> = {};
    for (const e of events)
      if (e.stepId) {
        if (e.type === 'step.started') statuses[e.stepId] = 'running';
        if (e.type === 'step.output') statuses[e.stepId] = 'completed';
        if (e.type === 'step.failed') statuses[e.stepId] = 'failed';
        if (e.type === 'step.skipped') statuses[e.stepId] = 'skipped';
      }
    if (events.some((e) => ['run.cancelled', 'run.failed'].includes(e.type)))
      for (const [id, status] of Object.entries(statuses))
        if (status === 'running') statuses[id] = 'stopped';
    const nodes: Node[] = [
      {
        id: 'input',
        type: 'workflow',
        position: { x: 20, y: 100 },
        data: {
          name: 'Workflow input',
          kind: 'input',
          detail: 'Prompt, event, or connected data',
          inputs: [],
          outputs: Object.keys(workflow.inputSchema.properties ?? {}).length
            ? Object.keys(workflow.inputSchema.properties)
            : ['$all'],
          footer: 'Input boundary',
        },
        selected: selected === 'input',
      },
    ];
    for (const s of workflow.steps) {
      const depth = depths[s.id] ?? 1,
        row = rows[depth] ?? 0;
      rows[depth] = row + 1;
      nodes.push({
        id: s.id,
        type: 'workflow',
        position: s.position ?? { x: 20 + depth * 285, y: 40 + row * 250 },
        selected: selected === s.id,
        data: {
          name: s.name,
          kind: s.kind,
          detail: s.intent,
          inputs: Object.keys(s.inputs).length ? Object.keys(s.inputs) : ['_after'],
          outputs: [...Object.keys(s.outputSchema.properties ?? {}), '$all'],
          footer:
            s.kind === 'model'
              ? `${s.config.tools?.length ?? 0} tools · ${s.config.maxTurns ?? 3} turns max`
              : s.kind === 'effect'
                ? s.config.connectionId
                : 'Deterministic',
          status: statuses[s.id],
        },
      });
    }
    nodes.push({
      id: 'output',
      type: 'workflow',
      position: { x: 20 + (Math.max(...Object.values(depths)) + 1) * 285, y: 100 },
      selected: selected === 'output',
      data: {
        name: 'Live output',
        kind: 'output',
        detail: 'Data and feature connection points',
        inputs: Object.keys(workflow.outputs),
        outputs: [],
        footer: events.some((e) => e.type === 'run.completed') ? 'Output ready' : 'Output boundary',
      },
    });
    const edges: any[] = [];
    const add = (
      source: string,
      target: string,
      sourceHandle: string,
      targetHandle: string,
      label?: string,
    ) =>
      edges.push({
        id: `${source}_${sourceHandle}_${target}_${targetHandle}`,
        source,
        target,
        sourceHandle,
        targetHandle,
        label,
        markerEnd: { type: MarkerType.ArrowClosed, width: 15, height: 15 },
        style: {
          stroke: statuses[source] === 'completed' ? '#45816b' : '#b7bfcc',
          strokeWidth: 1.4,
        },
        animated: statuses[target] === 'running',
      });
    const mapped = (target: string, b: WorkflowStep['inputs']) =>
      Object.entries(b).forEach(([key, v]) => {
        if ('from' in v) {
          const [source, port] = v.from.split('.');
          const n = nodes.find((n) => n.id === source);
          const handles = (n?.data.outputs as string[]) ?? [];
          add(
            source,
            target,
            port && handles.includes(port) ? port : handles.includes('$all') ? '$all' : handles[0],
            key,
          );
        }
      });
    for (const s of workflow.steps) {
      mapped(s.id, s.inputs);
      for (const d of s.dependsOn)
        if (!Object.values(s.inputs).some((b) => 'from' in b && b.from.split('.')[0] === d)) {
          const n = nodes.find((n) => n.id === d);
          add(
            d,
            s.id,
            (n?.data.outputs as string[])[0],
            Object.keys(s.inputs)[0] ?? '_after',
            'after',
          );
        }
    }
    mapped('output', workflow.outputs);
    return { nodes, edges };
  }, [workflow, selected, events]);
  const [nodes, setNodes, onNodesChange] = useNodesState(projection.nodes);
  useEffect(() => setNodes(projection.nodes), [projection, setNodes]);
  return (
    <ReactFlow
      nodes={nodes}
      edges={projection.edges}
      nodeTypes={nodeTypes}
      onNodesChange={onNodesChange}
      onNodeClick={(_, n) => onSelect(n.id)}
      onConnect={locked ? undefined : onConnect}
      nodesConnectable={!locked}
      nodesDraggable={!locked}
      onNodeDragStop={(_, n) => {
        if (!locked && !['input', 'output'].includes(n.id)) onPosition(n.id, n.position);
      }}
      fitView
      fitViewOptions={{
        padding: 0.3,
        minZoom: 0.7,
        maxZoom: 0.8,
        nodes: [{ id: workflow.steps[0].id }],
      }}
      minZoom={0.2}
      maxZoom={1.5}
      deleteKeyCode={null}
      proOptions={{ hideAttribution: true }}
    >
      <ViewControls selected={selected} />
      <Background color="#d9dfe8" gap={22} size={1} />
      <Controls showInteractive={false} />
    </ReactFlow>
  );
}

function ViewControls({ selected }: { selected: string }) {
  const flow = useReactFlow();
  return (
    <Panel position="top-left" className="flow-view-controls">
      <button onClick={() => void flow.fitView({ padding: 0.15, minZoom: 0.2, maxZoom: 0.8 })}>
        Overview
      </button>
      <button
        onClick={() =>
          void flow.fitView({ nodes: [{ id: selected }], padding: 0.3, minZoom: 0.7, maxZoom: 0.9 })
        }
      >
        Focus block
      </button>
    </Panel>
  );
}
