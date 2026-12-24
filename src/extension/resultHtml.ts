import type { OperationResult, ResultConfiguration, ResultProvenance } from '@flamapy/ide-plugin-api';

// The results of the operations, as the IDE shows them.

/** Rows shown at most; a larger result says how many are not shown. */
export const MAX_ROWS = 500;

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
}

function cell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function metaText(meta: Record<string, unknown> | undefined): string {
  return Object.entries(meta ?? {}).map(([key, value]) => `${key}: ${cell(value)}`).join(' · ');
}

/** The whole result as text: tables with tabs, which a spreadsheet takes as columns. */
export function resultText(result: OperationResult): string {
  switch (result.kind) {
    case 'text':
      return result.value;
    case 'json':
      return JSON.stringify(result.value, null, 2);
    case 'table': {
      const rows = result.rows.map((row) => row.map((value) => cell(value).replace(/[\t\n]+/g, ' ')).join('\t'));
      return (result.columns.length === 1 ? rows : [result.columns.join('\t'), ...rows]).join('\n');
    }
    case 'configuration':
      return [
        metaText(result.meta),
        `Selected: ${result.selected.join(', ')}`,
        result.deselected ? `Deselected: ${result.deselected.join(', ')}` : '',
      ].filter(Boolean).join('\n');
    case 'configurations':
      return result.configurations.map(({ selected, meta }) => {
        const facts = metaText(meta);
        return selected.join(', ') + (facts ? ` (${facts})` : '');
      }).join('\n');
  }
}

function chips(names: readonly string[], kind = ''): string {
  if (names.length === 0) return '<i>none</i>';
  return names.map((name) => `<span class="chip ${kind}">${escapeHtml(name)}</span>`).join(' ');
}

function count(total: number, noun: string): string {
  return `<p class="quiet">${total} ${noun}${total === 1 ? '' : 's'}</p>`;
}

function truncated(total: number): string {
  return total > MAX_ROWS ? `<p class="quiet">… and ${total - MAX_ROWS} more, not shown. Copy the result to get them all.</p>` : '';
}

function configurationHtml({ selected, deselected, meta }: ResultConfiguration): string {
  const facts = metaText(meta);
  return `${facts ? `<p class="quiet">${escapeHtml(facts)}</p>` : ''}
    <p><b>Selected (${selected.length})</b> ${chips(selected)}</p>
    ${deselected ? `<p><b>Deselected (${deselected.length})</b> ${chips(deselected, 'off')}</p>` : ''}`;
}

function bodyHtml(result: OperationResult): string {
  switch (result.kind) {
    case 'text':
      return `<pre>${escapeHtml(result.value)}</pre>`;
    case 'json':
      return `<pre>${escapeHtml(JSON.stringify(result.value, null, 2))}</pre>`;
    case 'table': {
      const { columns, rows } = result;
      if (rows.length === 0) return '<p class="quiet">No results.</p>';
      const shown = rows.slice(0, MAX_ROWS);
      const content = columns.length === 1
        ? `<p>${chips(shown.map((row) => cell(row[0])))}</p>`
        : `<table><thead><tr>${columns.map((column) => `<th>${escapeHtml(column)}</th>`).join('')}</tr></thead>
           <tbody>${shown.map((row) => `<tr>${row.map((value) => `<td>${escapeHtml(cell(value))}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
      return count(rows.length, 'result') + content + truncated(rows.length);
    }
    case 'configuration':
      return configurationHtml(result);
    case 'configurations': {
      const { configurations } = result;
      if (configurations.length === 0) return '<p class="quiet">No configurations.</p>';
      const items = configurations.slice(0, MAX_ROWS).map(({ selected, meta }) => {
        const facts = metaText(meta);
        return `<li>${chips(selected)}${facts ? ` <span class="quiet">${escapeHtml(facts)}</span>` : ''}</li>`;
      });
      return `${count(configurations.length, 'configuration')}<ol>${items.join('')}</ol>${truncated(configurations.length)}`;
    }
  }
}

function provenanceHtml(provenance: ResultProvenance | undefined): string {
  if (!provenance) return '';
  const { exact, solver, caveats = [] } = provenance;
  return (exact ? '' : `<p class="warning"><b>Not exact</b>${escapeHtml(caveats.length ? `: ${caveats.join('; ')}` : '')}</p>`)
    + (solver ? `<p class="quiet">Solver: ${escapeHtml(solver.toUpperCase())}</p>` : '');
}

export function resultHtml(result: OperationResult): string {
  return bodyHtml(result) + provenanceHtml(result.provenance);
}
