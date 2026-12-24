import * as vscode from 'vscode';

import { registerCommand } from './commands';
import type { Engine } from './engine';
import type { Models } from './models';
import type { Operations } from './operations';

/** In the status bar: whether the active model is valid, and the solver. */
export function createStatusBar(engine: Engine, models: Models, operations: Operations): vscode.Disposable {
  const state = vscode.window.createStatusBarItem('flamapy.state', vscode.StatusBarAlignment.Left, 10);
  state.name = 'Flamapy: Model';
  const solver = vscode.window.createStatusBarItem('flamapy.solver', vscode.StatusBarAlignment.Left, 9);
  solver.name = 'Flamapy: Solver';
  solver.command = 'flamapy.selectSolver';
  solver.tooltip = 'Solver of the analysis operations';

  const update = () => {
    const { active } = models;
    void vscode.commands.executeCommand('setContext', 'flamapy.hasModel', Boolean(active));
    void vscode.commands.executeCommand('setContext', 'flamapy.isLoaded', engine.worker.isLoaded);
    void vscode.commands.executeCommand('setContext', 'flamapy.hasFailed', Boolean(engine.worker.loadError));
    if (!active) {
      state.hide();
      solver.hide();
      return;
    }
    const problems = models.problemCount(active);
    const validation = active.analysis.validation;
    state.command = undefined;
    state.tooltip = undefined;
    if (engine.worker.loadError) {
      state.text = '$(error) Flamapy could not start';
      state.tooltip = `Click to start it again. The error was: ${engine.worker.loadError}`;
      state.command = 'flamapy.restartEngine';
    } else if (!engine.worker.isLoaded) {
      state.text = '$(sync~spin) Loading flamapy';
    } else if (!validation) {
      state.text = '$(circle-outline) Flamapy is ready';
    } else if (validation.valid) {
      state.text = '$(check) Valid model';
    } else {
      state.text = `$(error) Model with ${problems} problem${problems === 1 ? '' : 's'}`;
      state.command = 'workbench.actions.view.problems';
    }
    solver.text = `$(server-process) ${operations.solverLabel()}`;
    state.show();
    solver.show();
  };
  let told: string | null = null;
  const tellError = async () => {
    const { loadError } = engine.worker;
    if (loadError === told) return;
    told = loadError;
    if (!loadError) return;
    const again = 'Start Again';
    const answer = await vscode.window.showErrorMessage(
      `Flamapy could not start. If it fails again, install the extension again. The error was: ${loadError}`, again);
    if (answer === again) engine.worker.restart();
  };
  update();
  void tellError();
  return vscode.Disposable.from(
    state, solver, engine.worker.onStateChange(() => void tellError()),
    registerCommand('restartEngine', () => engine.worker.restart()),
    engine.worker.onStateChange(update), models.onDidChangeActive(update),
    models.onDidValidate(update), operations.onDidChangeTreeData(update),
  );
}
