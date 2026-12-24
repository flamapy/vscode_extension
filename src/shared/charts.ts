import type { OperationRun } from '@flamapy/ide-plugin-api';

// The messages between the extension and the webviews of the graph and the charts.

export type ChartKind = 'graph' | 'distribution' | 'probabilities' | 'flowMap' | 'paretoFront';

export type ToChart =
  | { type: 'show'; kind: ChartKind; data: unknown }
  | { type: 'message'; text: string }
  /** The operation whose features the graph marks: null for none. */
  | { type: 'run'; run: OperationRun | null };

export type FromChart =
  | { type: 'ready' }
  /** The name of a feature was clicked in the graph. */
  | { type: 'open'; feature: string }
  /** The user does not want the marks any more. */
  | { type: 'clearMarks' }
  /** The user chose what the graph shows. */
  | { type: 'options'; options: unknown }
  | { type: 'save'; name: string; data: Uint8Array };
