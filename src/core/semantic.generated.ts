/* Generated from schema. Run npm run schema:types. Do not edit. */

export type SemanticBlock =
  | {
      id: string;
      version: number;
      name: string;
      kind: 'function';
      group: string;
      intent: string;
      inputs: {
        [k: string]: Port;
      };
      outputs: {
        [k: string]: Port;
      };
      bindings: {
        [k: string]: string;
      };
      enabledWhen?: string;
      constraints: string[];
      examples: Evaluation[];
      evaluations: Evaluation[];
      failure?: {
        route_to: string;
      };
      position?: {
        x: number;
        y: number;
      };
      config: {
        expressions: {
          [k: string]: string;
        };
      };
    }
  | {
      id: string;
      version: number;
      name: string;
      kind: 'decision';
      group: string;
      intent: string;
      inputs: {
        [k: string]: Port;
      };
      outputs: {
        [k: string]: Port;
      };
      bindings: {
        [k: string]: string;
      };
      enabledWhen?: string;
      constraints: string[];
      examples: Evaluation[];
      evaluations: Evaluation[];
      failure?: {
        route_to: string;
      };
      position?: {
        x: number;
        y: number;
      };
      config: {
        rules: {
          when?: string;
          value: string;
        }[];
        output: string;
      };
    }
  | {
      id: string;
      version: number;
      name: string;
      kind: 'effect';
      group: string;
      intent: string;
      inputs: {
        [k: string]: Port;
      };
      outputs: {
        [k: string]: Port;
      };
      bindings: {
        [k: string]: string;
      };
      enabledWhen?: string;
      constraints: string[];
      examples: Evaluation[];
      evaluations: Evaluation[];
      failure?: {
        route_to: string;
      };
      position?: {
        x: number;
        y: number;
      };
      config: {
        effect: string;
        payload: {
          [k: string]: string;
        };
      };
    }
  | {
      id: string;
      version: number;
      name: string;
      kind: 'model';
      group: string;
      intent: string;
      inputs: {
        [k: string]: Port;
      };
      outputs: {
        [k: string]: Port;
      };
      bindings: {
        [k: string]: string;
      };
      enabledWhen?: string;
      constraints: string[];
      examples: Evaluation[];
      evaluations: Evaluation[];
      failure?: {
        route_to: string;
      };
      position?: {
        x: number;
        y: number;
      };
      config: {
        provider: 'mock';
        strategy: 'keyword-classifier';
        input: string;
        output: string;
        labels: {
          [k: string]: string[];
        };
        fallback: string;
      };
    }
  | {
      id: string;
      version: number;
      name: string;
      kind: 'constraint';
      group: string;
      intent: string;
      inputs: {
        [k: string]: Port;
      };
      outputs: {
        [k: string]: Port;
      };
      bindings: {
        [k: string]: string;
      };
      enabledWhen?: string;
      constraints: string[];
      examples: Evaluation[];
      evaluations: Evaluation[];
      failure?: {
        route_to: string;
      };
      position?: {
        x: number;
        y: number;
      };
      config: {
        predicate: string;
        message: string;
        appliesTo: string[];
      };
    };

export interface SemanticProgram {
  schemaVersion: '1.0';
  id: string;
  version: number;
  name: string;
  description: string;
  inputs: {
    [k: string]: Port;
  };
  blocks: SemanticBlock[];
  edges: {
    id: string;
    from: {
      block: string;
      output: string;
    };
    to: {
      block: string;
      input: string;
    };
  }[];
  constraints: string[];
  evaluations: Evaluation[];
  outputs: {
    [k: string]: {
      block: string;
      output: string;
    }[];
  };
}
export interface Port {
  type: 'Text' | 'Number' | 'Money' | 'Boolean' | 'Enum' | 'List' | 'Object';
  values?: string[];
  nullable?: boolean;
  items?: Port;
  properties?: {
    [k: string]: Port;
  };
}
export interface Evaluation {
  id: string;
  name: string;
  input: {
    [k: string]: unknown;
  };
  expect: {
    [k: string]: unknown;
  };
  block?: string;
}
