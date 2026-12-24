import type { PluginSettings } from '@flamapy/ide-plugin-api';
import { AUTO_SOLVER, REST, WASM } from '@flamapy/web-core';
import * as vscode from 'vscode';

/** What the engine remembers: in the settings of VS Code what the user may want to edit. */
export class EngineSettings implements PluginSettings {
  constructor(private readonly memory: vscode.Memento) {}

  private get configuration(): vscode.WorkspaceConfiguration {
    return vscode.workspace.getConfiguration('flamapy');
  }

  get solver(): string {
    return this.memory.get('solver', AUTO_SOLVER);
  }
  set solver(solver: string) {
    void this.memory.update('solver', solver);
  }

  get computeBackend(): string {
    return this.configuration.get('computeBackend') === 'remote' ? REST : WASM;
  }
  get restApiUrl(): string {
    return this.configuration.get<string>('restApiUrl', '').trim();
  }

  get<T>(key: string, fallback: T): T {
    if (key === 'computeBackend') return this.computeBackend as T;
    if (key === 'restApiUrl') return this.restApiUrl as T;
    return this.memory.get(`engine.${key}`, fallback);
  }

  set<T>(key: string, value: T): void {
    if (key === 'computeBackend' || key === 'restApiUrl') return; // VS Code has them
    void this.memory.update(`engine.${key}`, value);
  }
}
