import * as vscode from 'vscode';

/** Quick operations do not need a notification. */
const NOTIFY_AFTER_MS = 800;

/**
 * Waits for an operation of the engine. When it takes a moment, shows a notification that can
 * stop it.
 */
export async function withStop<T>(title: string, stop: () => void, task: () => Promise<T>): Promise<T> {
  const running = task();
  const ended = running.then(() => true, () => true);
  const late = new Promise<false>((resolve) => setTimeout(() => resolve(false), NOTIFY_AFTER_MS));
  if (!(await Promise.race([ended, late]))) {
    void vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title, cancellable: true },
      async (_, token) => {
        token.onCancellationRequested(stop);
        await ended;
      },
    );
  }
  return running;
}
