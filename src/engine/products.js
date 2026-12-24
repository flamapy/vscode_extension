/* global handleMessage:writable, flamapyReadyPromise */
// Actions that the extension adds to the engine: product lines and defects, in Python. It loads after
// webworker.js, whose queue then also has these.
const ideActions = handleMessage;
let productsReady;

async function loadProducts({ folder, wheels }) {
  const { pyodide } = self.flamapy;
  if (wheels.length > 0) await self.flamapy.installPlugin({ wheelRefs: wheels });
  for (const file of ['products.py', 'numbers.py']) {
    const source = await fetch(new URL(file, folder));
    await pyodide.runPythonAsync(await source.text());
  }
}

/** Leaves the files that a model imports next to where flamapy reads it, and only those. */
let imported = [];
function setImports(files) {
  const { FS } = self.flamapy.pyodide;
  for (const file of imported) FS.unlink(file);
  imported = [];
  for (const [name, text] of Object.entries(files)) {
    const file = `${FS.cwd()}/${name}`;
    FS.mkdirTree(file.slice(0, file.lastIndexOf('/')));
    FS.writeFile(file, text);
    imported.push(file);
  }
}

handleMessage = async (event) => {
  const { action, data, msgId } = event.data;
  if (!action?.startsWith('products.')) return ideActions(event);
  try {
    await flamapyReadyPromise;
    if (action === 'products.setImports') {
      setImports(data);
      self.postMessage({ results: null, action, msgId });
      return;
    }
    productsReady ??= loadProducts(self.productAssets);
    await productsReady;
    const { pyodide } = self.flamapy;
    pyodide.globals.set('product_request', JSON.stringify(data ?? null));
    const results = await pyodide.runPythonAsync(
      `product_actions[${JSON.stringify(action)}](json.loads(product_request))`,
    );
    self.postMessage({ results: JSON.parse(results), action, msgId });
  } catch (error) {
    self.postMessage({ error: error.message || String(error), action, msgId });
  }
};
