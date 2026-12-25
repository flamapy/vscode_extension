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
import { Memory } from './memory';
import { Models } from './models';
import { registerGraphEditing } from './graphEditing';
import { registerNavigation } from './navigation';
import { registerOutline } from './outline';
import { Operations } from './operations';
import { Plugins } from './plugins';
import { ProductLine } from './productLine';
import { Projects } from './projects';
import { Reasoner } from './reasoner';
import { Results } from './results';
import { EngineSettings } from './settings';
import { registerSolverCommand } from './solvers';
import { createStatusBar } from './statusBar';
import { ProductTests } from './testing';

export function activate(context: vscode.ExtensionContext): void {
  const memory = new Memory(context.globalState);
  const settings = new EngineSettings(memory);
  // It starts now, so that it is ready when the user runs the first operation.
  const engine = createEngine(path.join(context.extensionPath, 'dist'), settings);
  const models = new Models(engine, settings);
  const results = new Results();
  const charts = new Charts(context.extensionUri, engine, models, results, settings, memory);
  const operations = new Operations(engine, models, results, settings);
  const plugins = new Plugins(context.extensionUri, engine, models, operations, results, settings, memory);
  operations.pluginViews = () => plugins.views();
  const reasoner = new Reasoner(path.join(context.extensionPath, 'dist'));
  // The defects and the use of the features may take seconds: the editor does not wait for them.
  const background = new Reasoner(path.join(context.extensionPath, 'dist'));
  const projects = new Projects(models, background);
  const productLine = new ProductLine(context.extensionUri, models, projects);
  const pickProject = (item?: unknown) => productLine.pickProject(item as Parameters<ProductLine['pickProject']>[0]);
  context.subscriptions.push(
    projects,
    new ConfigurationEditor(models, projects, results, reasoner),
    productLine,
    registerBulkCommands(models, projects, reasoner, pickProject),
    new ProductTests(projects, productLine, results, reasoner),
    new ConfigurationMap(projects, pickProject),
    registerCompareCommand(models, results, reasoner, projects),
    plugins, plugins.onDidChange(() => operations.refresh()),
    engine, reasoner, background, models, results, charts, operations,
    operations.onDidRun(({ model, run }) => charts.showRun(model, run)),
    new Metrics(models),
    new Defects(models, background),
    registerNavigation(projects, models),
    registerOutline(),
    registerGraphEditing(),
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
