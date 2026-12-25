// A plugin of the web IDE that uses most of what a plugin can, for plugins.e2e.ts. By hand: it
// is what a build of a plugin leaves, with the modules of the IDE as imports.
import { serviceId } from '@flamapy/ide-plugin-api';
import { useEffect, useState } from 'react';
import { jsx, jsxs } from 'react/jsx-runtime';

const button = (label, onClick) => jsx('button', { type: 'button', onClick, children: label }, label);

export default {
  manifest: { id: 'test.everything', name: 'Everything', version: '1.2.3', engines: { pluginApi: '^1.2.0' }, dependencies: ['flamapy.engine'] },
  activate({ shell, services, settings, subscriptions }) {
    const analysis = services.get(serviceId('flamapy.engine.analysis'));
    const worker = services.get(serviceId('flamapy.engine.worker'));
    const editor = services.get(serviceId('flamapy.engine.modelEditor'));
    const { documents } = shell;

    function Tree() {
      const [features, setFeatures] = useState([]);
      const [last, setLast] = useState('nothing');
      const [note, setNote] = useState(settings.get('note', ''));
      const [error, setError] = useState('');
      const attempt = (task) => () => task().then(() => setError('no error'), ({ message }) => setError(message));
      useEffect(() => {
        const read = () => analysis.validation?.valid && analysis.getFeatures().then(setFeatures);
        read();
        const all = [
          analysis.onValidationChange(read),
          shell.operations.onDidRun(({ id, result }) => setLast(`${id} ${result.rows?.length ?? result.value}`)),
        ];
        return () => all.forEach((one) => one.dispose());
      }, []);
      return jsxs('div', { children: [
        jsx('p', { 'data-testid': 'features', children: [...features].sort().join(' ') }),
        jsx('p', { 'data-testid': 'last', children: last }),
        jsx('p', { 'data-testid': 'error', children: error }),
        jsx('input', { 'aria-label': 'Note', value: note, onChange: ({ target }) => { setNote(target.value); settings.set('note', target.value); } }),
        button('Add', attempt(() => editor.addFeature('Shop', 'New one', 'optional'))),
        button('Two at once', attempt(async () => {
          documents.applyEdits([{ start: documents.getText().length, end: documents.getText().length, newText: '// one\n' }], 'test');
          documents.applyEdits([{ start: documents.getText().length, end: documents.getText().length, newText: '// two\n' }], 'test');
        })),
        button('Rename', attempt(() => editor.renameFeature('Card', 'CreditCard'))),
        button('Name for no template', attempt(() => editor.renameFeature('Card', 'Credit card'))),
        button('Wrong name', attempt(() => editor.renameFeature('Card', 'Cash'))),
        button('Another text', attempt(async () => {
          const count = () => worker.call('executeFacadeOperation', { method: 'configurations_number', args: {}, withData: true });
          const [, other, , own] = await Promise.all([
            worker.call('validateModel', 'features\n    A\n        optional\n            B\n'), count(),
            worker.call('validateModel', documents.getText()), count(),
          ]);
          throw new Error([other, own].map(({ result }) => JSON.parse(result).data).join(' and '));
        })),
        button('Install Python', attempt(async () => {
          await worker.call('installPlugin', { wheelRefs: [new URL('hello_python-1.0-py3-none-any.whl', import.meta.url).href] });
          throw new Error('Installed');
        })),
        button('Connect', attempt(async () => {
          const connect = services.get(serviceId('flamapy.network')).fetchFor(import.meta.url);
          const response = await connect(settings.get('note'), { method: 'POST', headers: { authorization: 'Bearer key' }, body: 'hello' });
          throw new Error(`${response.status} ${await response.text()}`);
        })),
        button('Connect alone', attempt(() => fetch(settings.get('note')))),
        button('Python of others', attempt(() => worker.call('installPlugin', { wheelRefs: ['https://example.org/a-1.0-py3-none-any.whl'] }))),
        button('Undo', async () => documents.undo()),
        button('Export', attempt(async () => shell.files.save('model.json', new Blob([await analysis.exportModel('json')])))),
        button('Problem', async () => shell.problems.set('test', [{ message: 'A problem of the plugin', severity: 'warning', line: 2 }])),
        button('Window', async () => shell.modals.open((close) => button('Close it', close))),
        button('Other view', async () => shell.views.open('test.other')),
      ] });
    }

    subscriptions.push(
      shell.views.register({ id: 'test.tree', title: 'Tree', component: Tree, onBeforeOpen: async () =>
        ((await analysis.ensureValidated())?.valid ? { ok: true } : { ok: false, message: 'Fix the model first.' }) }),
      shell.views.register({ id: 'test.other', title: 'Other', component: () => jsx('p', { children: 'The other view' }) }),
      shell.views.register({ id: 'test.broken', title: 'Broken', component: () => { throw new Error('on purpose'); } }),
      shell.sidebar.register({ id: 'test.panel', title: 'Panel', side: 'right', component: () => jsx('p', { children: 'The side panel' }) }),
      shell.statusBar.registerItem({ id: 'test.status', side: 'left', component: () => jsx('span', { children: 'Status of the plugin' }) }),
      shell.menus.registerItem({ id: 'test.item', menu: 'export', label: 'Say hello', run: () => shell.output.show('Hello', 'Hello from the plugin') }),
      shell.operations.register({
        id: 'test.times', menu: 'analysis', label: 'Features times a number', inputs: [{ name: 'by', label: 'Number', kind: 'integer', required: true }],
        run: async ({ by }) => ({ kind: 'text', value: String((await analysis.getFeatures()).length * by) }),
      }),
      shell.operations.register({
        id: 'test.slow', menu: 'analysis', label: 'Something slow',
        run: (_, { signal, progress }) => new Promise((__, reject) => {
          progress({ message: 'Half way', fraction: 0.5 });
          signal.addEventListener('abort', () => reject(new Error('stopped')));
        }),
      }),
    );
  },
};
