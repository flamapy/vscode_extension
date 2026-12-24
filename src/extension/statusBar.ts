import * as vscode from 'vscode';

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
    if (!active) {
      state.hide();
      solver.hide();
      return;
    }
    const problems = models.problemCount(active);
    const validation = active.analysis.validation;
    state.command = undefined;
    if (!engine.worker.isLoaded) {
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
  update();
  return vscode.Disposable.from(
    state, solver, engine.worker.onStateChange(update), models.onDidChangeActive(update),
    models.onDidValidate(update), operations.onDidChangeTreeData(update),
  );
}
