import type { InputSpec, Marker, OperationResult, OperationRun, TextEdit } from '@flamapy/ide-plugin-api';

// The messages between the extension and the tab where the plugins of the web IDE run.

/** What the services of the engine say without asking it. */
export interface EngineState {
  isLoaded: boolean;
  loadError: string | null;
  catalog: unknown;
  backends: string[];
  solver: string;
  computeBackend: string;
  restApiUrl: string;
  flamapyPlugins: unknown[];
  urlPythonPlugins: unknown[];
}

/** Something that a plugin adds to the menus of the IDE. */
export interface PluginAction {
  key: string;
  label: string;
  plugin: string;
  /** Only the operations: the extension asks for the inputs and shows the result. */
  operation?: { id: string; inputs: InputSpec[]; requiresValidModel: boolean };
}

export interface LoadedPlugin {
  /** Its address. */
  key: string;
  name?: string;
  version?: string;
  views?: Array<{ id: string; title: string }>;
  problem?: string;
}

export type ToPlugins =
  | { type: 'start'; text: string; engine: EngineState; settings: Record<string, string>; addresses: string[]; view?: string }
  | { type: 'text'; text: string }
  | { type: 'engine'; engine: EngineState }
  | { type: 'run'; run: OperationRun }
  | { type: 'openView'; view: string }
  | { type: 'act'; id: number; key: string; args: Record<string, unknown> }
  | { type: 'stop'; id: number }
  | { type: 'inputUndo'; redo: boolean }
  | { type: 'answer'; id: number; value?: unknown; error?: { name: string; message: string } };

export type FromPlugins =
  | { type: 'ready' }
  | { type: 'call'; id: number; method: 'engine' | 'worker' | 'analysis' | 'rename' | 'network'; name: string; args: unknown[] }
  /** The text changed in the tab. Without `edits` it is another text. */
  | { type: 'edits'; before: string; text: string; edits?: readonly TextEdit[] }
  | { type: 'undo' | 'redo' | 'pickAction' | 'openSettings' }
  | { type: 'setting'; key: string; value: string }
  | { type: 'save'; name: string; data: Uint8Array }
  | { type: 'output'; label: string; result: OperationResult | string }
  | { type: 'problems'; source: string; markers: Marker[] }
  | { type: 'actions'; actions: PluginAction[] }
  | { type: 'loaded'; plugins: LoadedPlugin[] }
  | { type: 'progress'; id: number; text: string }
  | { type: 'acted'; id: number; result?: OperationResult; error?: string };
