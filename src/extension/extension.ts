import path from 'node:path';
import * as vscode from 'vscode';

import { registerBulkCommands } from './bulk';
import { Charts } from './charts';
import { registerCompareCommand } from './compare';
import { ConfigurationEditor } from './configurationEditor';
import { ConfigurationMap } from './configurationMap';
import { Defects } from './defects';
import { createEngine } from './engine';
import { registerFileCommands } from './files';
import { registerGuideCommand } from './guide';
import { registerLanguage } from './language';
import { Metrics } from './metrics';
import { Models } from './models';
import { registerNavigation } from './navigation';
import { Operations } from './operations';
import { ProductLine } from './productLine';
import { Projects } from './projects';
import { Results } from './results';
import { EngineSettings } from './settings';
import { registerSolverCommand } from './solvers';
import { createStatusBar } from './statusBar';

export function activate(context: vscode.ExtensionContext): void {
  const settings = new EngineSettings(context.globalState);
  // It starts now, so that it is ready when the user runs the first operation.
  const engine = createEngine(path.join(context.extensionPath, 'dist'), settings);
  const models = new Models(engine, settings);
  const results = new Results();
  const charts = new Charts(context.extensionUri, engine, models, results, settings);
  const operations = new Operations(engine, models, results, settings);
  const projects = new Projects(models);
  const productLine = new ProductLine(context.extensionUri, models, projects);
  const pickProject = (item?: unknown) => productLine.pickProject(item as Parameters<ProductLine['pickProject']>[0]);
  context.subscriptions.push(
    projects,
    new ConfigurationEditor(models, projects, results),
    productLine,
    registerBulkCommands(models, projects, pickProject),
    new ConfigurationMap(projects, pickProject),
    registerCompareCommand(models, results),
    engine, models, results, charts, operations,
    new Metrics(models),
    new Defects(models),
    registerNavigation(projects),
    createStatusBar(engine, models, operations),
    registerFileCommands(context.extensionUri, engine, models),
    registerSolverCommand(engine),
    registerLanguage(models),
    registerGuideCommand(context.extensionUri),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (!event.affectsConfiguration('flamapy')) return;
      for (const { analysis } of models.all()) {
        analysis.setComputeBackend(settings.computeBackend);
        analysis.setRestApiUrl(settings.restApiUrl);
      }
    }),
  );
}
