// BLK-107: Blocks ships its own TypeScript declarations (types/, written by scripts/types.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import { buildTypes, checkTypes, jsEntries, loosen, typedFileFor, typesPathFor } from '../scripts/types.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const entries = jsEntries(pkg.exports);
const built = buildTypes();

/** Type-check files as an app would, resolving `@mn/blocks` to this package. */
function typeErrors(files, resolution, { skipLibCheck = true } = {}) {
  const options = {
    strict: true,
    noEmit: true,
    jsx: ts.JsxEmit.ReactJSX,
    target: ts.ScriptTarget.ES2022,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
    types: ['node'],
    skipLibCheck,
    ...(resolution === 'bundler'
      ? { module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler }
      : { module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext }),
  };
  const program = ts.createProgram(files, options);
  return ts.getPreEmitDiagnostics(program).map((d) => {
    const msg = ts.flattenDiagnosticMessageText(d.messageText, '\n');
    if (!d.file) return msg;
    const { line } = d.file.getLineAndCharacterOfPosition(d.start ?? 0);
    return `${path.relative(root, d.file.fileName)}:${line + 1} ${msg}`;
  });
}

describe('type declarations (BLK-107)', () => {
  it('types/ and package.json match the source (npm run types)', () => {
    expect(checkTypes(built)).toEqual([]);
  });

  it('every JS entry in exports has a types condition first, pointing at a file that exists', () => {
    expect(entries.length).toBeGreaterThan(20);
    for (const [sub, target] of Object.entries(pkg.exports)) {
      if (typeof target === 'string') {
        expect(target, sub).toMatch(/\.css$|package\.json$/);
        continue;
      }
      expect(Object.keys(target), sub).toEqual(['types', 'default']);
      expect(target.types, sub).toBe(typesPathFor(target.default));
      expect(fs.existsSync(path.join(root, target.types)), target.types).toBe(true);
    }
    expect(pkg.files).toContain('types');
  });

  it('every runtime export of every entry is declared', async () => {
    const program = ts.createProgram(entries.map((e) => path.join(root, e.types)), { noEmit: true, skipLibCheck: true, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext, types: ['node'] });
    const checker = program.getTypeChecker();
    for (const e of entries) {
      const mod = await import(path.join(root, e.src));
      const sf = program.getSourceFile(path.join(root, e.types));
      const declared = new Set(checker.getExportsOfModule(checker.getSymbolAtLocation(sf)).map((s) => s.escapedName));
      const missing = Object.keys(mod).filter((name) => !declared.has(name));
      expect(missing, `${e.sub} exports without a declaration`).toEqual([]);
    }
  }, 60_000);

  it('every value a hand-written typed/ file declares is really exported (no drift)', async () => {
    let checked = 0;
    for (const e of entries) {
      const file = typedFileFor(e.sub);
      if (!fs.existsSync(file)) continue;
      const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
      const values = [];
      for (const st of sf.statements) {
        const exported = st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
        if (!exported) continue;
        if (ts.isVariableStatement(st)) values.push(...st.declarationList.declarations.map((d) => d.name.text));
        else if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && st.name) values.push(st.name.text);
      }
      const mod = await import(path.join(root, e.src));
      expect(values.filter((n) => !(n in mod)), `${path.relative(root, file)} declares names ${e.sub} doesn't export`).toEqual([]);
      checked += values.length;
    }
    expect(checked).toBeGreaterThan(50);
  }, 60_000);

  it('a hand-written name is what an app gets (not shadowed), and it takes every prop the source does', () => {
    const typesProgram = ts.createProgram(entries.map((e) => path.join(root, e.types)), { noEmit: true, skipLibCheck: true, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext, jsx: ts.JsxEmit.ReactJSX, types: ['node'] });
    const tc = typesProgram.getTypeChecker();
    const srcProgram = ts.createProgram(entries.map((e) => path.join(root, e.src)), { allowJs: true, noEmit: true, jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext, types: ['node'] });
    const sc = srcProgram.getTypeChecker();
    const resolve = (c, sym) => (sym.flags & ts.SymbolFlags.Alias ? c.getAliasedSymbol(sym) : sym);
    /** The names a source export destructures from its first argument (props), or null. */
    const sourceProps = (sym) => {
      const decl = sym.valueDeclaration ?? sym.declarations?.[0];
      let fn = decl && ts.isFunctionDeclaration(decl) ? decl : null;
      const init = decl && ts.isVariableDeclaration(decl) ? decl.initializer : null;
      if (init && ts.isCallExpression(init) && /forwardRef$/.test(init.expression.getText())) fn = init.arguments[0];
      else if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) fn = init;
      const pattern = fn?.parameters?.[0]?.name;
      if (!pattern || !ts.isObjectBindingPattern(pattern)) return null;
      return pattern.elements.filter((el) => !el.dotDotDotToken).map((el) => (el.propertyName ?? el.name).getText());
    };
    const shadowed = [];
    const missing = [];
    let compared = 0;
    for (const e of entries) {
      const typedFile = typedFileFor(e.sub);
      if (!fs.existsSync(typedFile)) continue;
      const entrySym = tc.getSymbolAtLocation(typesProgram.getSourceFile(path.join(root, e.types)));
      const srcSym = sc.getSymbolAtLocation(srcProgram.getSourceFile(path.join(root, e.src)));
      const srcExports = new Map(sc.getExportsOfModule(srcSym).map((s) => [s.escapedName, resolve(sc, s)]));
      const typedSf = ts.createSourceFile(typedFile, fs.readFileSync(typedFile, 'utf8'), ts.ScriptTarget.Latest, true);
      const typedNames = typedSf.statements
        .filter((st) => st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword))
        .flatMap((st) => (ts.isVariableStatement(st) ? st.declarationList.declarations.map((d) => d.name.text) : st.name ? [st.name.text] : []));
      for (const exp of tc.getExportsOfModule(entrySym)) {
        if (!typedNames.includes(exp.escapedName)) continue;
        const target = resolve(tc, exp);
        const file = (target.declarations?.[0]?.getSourceFile().fileName ?? '').split(path.sep).join('/');
        if (!file.includes('/types/typed/')) shadowed.push(`${e.sub} ${exp.escapedName} comes from ${path.relative(root, file)}`);
        const src = srcExports.get(exp.escapedName);
        const names = src && sourceProps(src);
        if (!names?.length || !target.valueDeclaration) continue;
        const t = tc.getTypeOfSymbol(target);
        const sigs = t.getCallSignatures().length ? t.getCallSignatures() : (t.types ?? []).flatMap((u) => u.getCallSignatures()); // ComponentType is a union
        const param = sigs[0]?.getParameters()[0];
        if (!param) { missing.push(`${e.sub} ${exp.escapedName}: takes no props, the source takes ${names.join(', ')}`); continue; }
        const pt = tc.getNonNullableType(tc.getTypeOfSymbol(param)); // an optional argument is `T | undefined`
        if (pt.getStringIndexType()) continue;
        const have = new Set(tc.getPropertiesOfType(pt).map((p) => p.escapedName));
        const lack = names.filter((n) => !have.has(n));
        if (lack.length) missing.push(`${e.sub} ${exp.escapedName}: ${lack.join(', ')}`);
        compared++;
      }
    }
    expect(shadowed, 'hand-written names that lose to a generated one').toEqual([]);
    expect(missing, 'props the source takes that the hand-written type lacks (add them to typed/)').toEqual([]);
    expect(compared).toBeGreaterThan(30);
  }, 60_000);

  it('an app type-checks against Blocks (bundler and nodenext resolution)', () => {
    // Inside the package, so `@mn/blocks` resolves to it by its own name, as in an app's node_modules.
    const all = path.join(root, 'test', 'types', `.all-entries-${process.pid}.ts`);
    fs.writeFileSync(all, entries.map((e, i) => `import * as e${i} from '${path.posix.join(pkg.name, e.sub)}';\nvoid e${i};`).join('\n') + '\nexport {};\n');
    try {
      const files = [path.join(root, 'test', 'types', 'consumer.tsx'), all];
      expect(typeErrors(files, 'bundler')).toEqual([]);
      expect(typeErrors(files, 'nodenext')).toEqual([]);
      // Without skipLibCheck too: Blocks' own declarations must be valid, not just usable.
      expect(typeErrors([all], 'bundler', { skipLibCheck: false }).filter((m) => !m.startsWith('node_modules/'))).toEqual([]);
    } finally {
      fs.rmSync(all, { force: true });
    }
  }, 120_000);

  it('a forwardRef component keeps its props, and all of them are optional', () => {
    const button = [...built].find(([f]) => f.endsWith('/types/src/Button.d.ts'))[1];
    expect(button).toMatch(/ForwardRefExoticComponent<\{ variant\?: string; size\?: string;[^>]*\[prop: string\]: any; \} & import\("react"\)\.RefAttributes<any>>/);
  });

  it('loosen makes parameters and destructured props optional and adds names TypeScript dropped', () => {
    const out = loosen([
      'export function a(x: any, { p, q }?: {',
      '    p?: {};',
      '}): void;',
      'export function b({ r }: { r: any; [x: string]: any }, ...rest: any[]): void;',
      'export const c: (y: string) => void;',
      'export function d(max?: 255, { on, mode }?: { on?: (v: string) => void; mode?: "auto"; }): { values: {}; };',
    ].join('\n'));
    // a literal default widens, a callback inside an argument keeps its own parameters, an empty object type becomes any
    expect(out).toContain('d(max?: number, { on, mode }?: { on?: (v: string) => void; mode?: string; }): { values: any; }');
    expect(out).toContain('a(x?: any, { p, q }?: {\n    p?: any;\n    q?: any;\n})');
    expect(out).toContain('b({ r }?: { r?: any; [x: string]: any }, ...rest: any[])');
    expect(out).toContain('(y?: string) => void');
  });
});
