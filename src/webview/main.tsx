import FeatureFlowMap from '@flamapy/web-ui/src/FeatureFlowMap.jsx';
import FeatureInclusionProbabilitiesChart from '@flamapy/web-ui/src/FeatureInclusionProbabilitiesChart.jsx';
import FeatureModelVisualization from '@flamapy/web-ui/src/FeatureModelVisualization.jsx';
import ParetoFrontChart from '@flamapy/web-ui/src/ParetoFrontChart.jsx';
import ProductDistributionChart from '@flamapy/web-ui/src/ProductDistributionChart.jsx';
import ResultProvenance from '@flamapy/web-ui/src/ResultProvenance.jsx';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

import { nameOfNode } from '../product/uvlTree';
import type { FromChart, ToChart } from '../shared/charts';
import './main.css';

declare function acquireVsCodeApi(): { postMessage(message: FromChart): void };
const vscode = acquireVsCodeApi();

async function saveFile(name: string, data: Blob): Promise<void> {
  vscode.postMessage({ type: 'save', name, data: new Uint8Array(await data.arrayBuffer()) });
}

function useDarkClass(): void {
  useEffect(() => {
    const update = () => {
      const { classList } = document.body;
      const light = classList.contains('vscode-light') || classList.contains('vscode-high-contrast-light');
      document.documentElement.classList.toggle('dark', !light);
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);
}

/** The feature of the node of the graph that has an element. */
function featureOf(element: Element): string | undefined {
  const text = element.closest('g.rd3t-node, g.rd3t-leaf-node')?.querySelector('text[style]')?.textContent;
  return text ? nameOfNode(text) : undefined;
}

interface TreeNode {
  name: string;
  attributes?: { isMandatory?: boolean; isOptional?: boolean };
  children?: TreeNode[];
}

function nodeOf(tree: TreeNode, name: string): TreeNode | undefined {
  if (tree.name === name) return tree;
  for (const child of tree.children ?? []) {
    const found = nodeOf(child, name);
    if (found) return found;
  }
  return undefined;
}

/** What the menu of a feature depends on. */
function menuOf(tree: TreeNode, feature: string | undefined) {
  if (!feature) return {};
  if (feature === tree.name) return { flamapyPlace: 'root' };
  const { isMandatory, isOptional } = nodeOf(tree, feature)?.attributes ?? {};
  return { flamapyPlace: isMandatory ? 'mandatory' : isOptional ? 'optional' : 'group' };
}

function Chart({ message }: { message: Extract<ToChart, { type: 'show' }> }) {
  const { kind, data } = message;
  switch (kind) {
    case 'graph': {
      const { tree, constraints, model, options } = data as { tree: TreeNode; constraints: string[]; model: string; options?: unknown };
      // The graph reads its options once, when it opens.
      const settings = {
        get: (_key: string, byDefault: unknown) => options ?? byDefault,
        set: (_key: string, value: unknown) => vscode.postMessage({ type: 'options', options: value }),
      };
      return (
        <div
          className="graph h-screen overflow-hidden"
          onClick={({ target }) => {
            const feature = (target as Element).closest('text') && featureOf(target as Element);
            if (feature) vscode.postMessage({ type: 'open', feature });
          }}
          // VS Code reads the attribute after this, to decide what the menu has.
          onContextMenuCapture={({ target, currentTarget }) => {
            const feature = featureOf(target as Element);
            currentTarget.dataset.vscodeContext = JSON.stringify({ flamapyFeature: Boolean(feature), ...menuOf(tree, feature), feature, model, preventDefaultContextMenuItems: true });
          }}
        >
          <FeatureModelVisualization treeData={tree} constraints={constraints} saveFile={saveFile} settings={settings} />
        </div>
      );
    }
    case 'distribution':
    case 'probabilities': {
      const Component = kind === 'distribution' ? ProductDistributionChart : FeatureInclusionProbabilitiesChart;
      return (
        <div>
          <div className="px-6">
            <ResultProvenance provenance={(data as { provenance?: unknown }).provenance} />
          </div>
          <Component data={data} saveFile={saveFile} />
        </div>
      );
    }
    case 'flowMap':
      return <FeatureFlowMap data={data} />;
    case 'paretoFront':
      return <ParetoFrontChart data={data} saveFile={saveFile} />;
  }
}

function App() {
  const [message, setMessage] = useState<ToChart>({ type: 'message', text: 'Computing…' });
  useDarkClass();
  useEffect(() => {
    const receive = ({ data }: MessageEvent<ToChart>) => setMessage(data);
    window.addEventListener('message', receive);
    vscode.postMessage({ type: 'ready' });
    return () => window.removeEventListener('message', receive);
  }, []);
  if (message.type === 'show') return <Chart message={message} />;
  return <p className="p-8 text-center opacity-80">{message.text}</p>;
}

createRoot(document.getElementById('root')!).render(<App />);
