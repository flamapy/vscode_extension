import type * as vscode from 'vscode';

/** VS Code takes a moment to give back what was just written, and meanwhile a second change would undo the first. */
export class Memory implements vscode.Memento {
  private readonly written = new Map<string, unknown>();
  constructor(private readonly store: vscode.Memento) {}
  keys(): readonly string[] {
    return [...new Set([...this.store.keys(), ...this.written.keys()])];
  }
  get<T>(key: string): T | undefined;
  get<T>(key: string, fallback: T): T;
  get<T>(key: string, fallback?: T): T | undefined {
    return (this.written.has(key) ? (this.written.get(key) as T | undefined) : this.store.get<T>(key)) ?? fallback;
  }
  async update(key: string, value: unknown): Promise<void> {
    this.written.set(key, value);
    await this.store.update(key, value);
  }
}
