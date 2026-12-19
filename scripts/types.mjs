// Writes TypeScript declarations for every JS entry in package.json `exports`
// into types/, so TypeScript apps get Blocks' types without writing their own.
//
//   npm run types           write types/
//   npm run types:check     fail when types/ is not what the source gives (in verify)
//
// The source is plain JS, so it never says which arguments or props are required.
// TypeScript's own output treats every argument and prop without a default as
// required; that would make `<Modal title="x">` an error for leaving out
// `subtitle`. So after emitting, every parameter and every prop of a destructured
// first parameter becomes optional. `forwardRef` components (Button, the inputs)
// would come out with no props at all; their props are read from the inner
// function and put back. Tighter types belong in the source as JSDoc, which
// TypeScript reads; this script picks them up.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// Paths are kept with '/' everywhere (TypeScript's file names use it, also on Windows).
const slash = (p) => p.split(path.sep).join('/');
const P = path.posix;
const root = slash(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
const outDir = `${root}/types`;
const pkg = JSON.parse(fs.readFileSync(`${root}/package.json`, 'utf8'));

/** Every JS entry: [subpath, source file, declared types file]. */
export function jsEntries(exportsMap = pkg.exports) {
  const list = [];
  for (const [sub, target] of Object.entries(exportsMap)) {
    const src = typeof target === 'string' ? target : target.default;
    if (!/\.jsx?$/.test(src)) continue;
    list.push({ sub, src, types: typeof target === 'string' ? null : target.types });
  }
  return list;
}

/** Where a source file's declarations go: ./src/Button.jsx → ./types/src/Button.d.ts */
export function typesPathFor(src) {
  return './' + path.posix.join('types', src.replace(/^\.\//, '').replace(/\.jsx?$/, '.d.ts'));
}

const options = {
  allowJs: true,
  declaration: true,
  emitDeclarationOnly: true,
  jsx: ts.JsxEmit.ReactJSX,
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  target: ts.ScriptTarget.ES2022,
  rootDir: root,
  outDir,
  skipLibCheck: true,
  strict: false,
  types: ['node'],
};

const printer = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed, removeComments: true });

function isForwardRefCall(node) {
  if (!node || !ts.isCallExpression(node)) return false;
  const callee = node.expression;
  const name = ts.isIdentifier(callee) ? callee.text
    : ts.isPropertyAccessExpression(callee) ? callee.name.text : '';
  return name === 'forwardRef';
}

/** The props of each exported `const X = forwardRef(function X(props, ref) {…})`, by source file and name, as type text. */
function forwardRefProps(program) {
  const checker = program.getTypeChecker();
  const found = new Map();
  for (const sf of program.getSourceFiles()) {
    if (sf.isDeclarationFile || !sf.fileName.startsWith(root + '/') || sf.fileName.includes('node_modules')) continue;
    for (const stmt of sf.statements) {
      if (!ts.isVariableStatement(stmt)) continue;
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !isForwardRefCall(decl.initializer)) continue;
        const fn = decl.initializer.arguments[0];
        if (!fn || !(ts.isFunctionExpression(fn) || ts.isArrowFunction(fn)) || !fn.parameters[0]) continue;
        const pattern = fn.parameters[0].name;
        // The checker would read the props through forwardRef's generic (`{}`), so
        // build them from the destructuring: each name optional, typed by its default.
        if (!ts.isObjectBindingPattern(pattern)) {
          found.set(`${sf.fileName}#${decl.name.text}`, '{ [prop: string]: any }');
          continue;
        }
        const members = [];
        for (const el of pattern.elements) {
          if (el.dotDotDotToken) { members.push('[prop: string]: any;'); continue; }
          const name = bindingName(el);
          if (!name) continue;
          let typeText = 'any';
          if (el.initializer) {
            const t = checker.getBaseTypeOfLiteralType(checker.getTypeAtLocation(el.initializer));
            const node = checker.typeToTypeNode(t, undefined, ts.NodeBuilderFlags.NoTruncation);
            if (node) typeText = printer.printNode(ts.EmitHint.Unspecified, node, sf);
            typeText = typeText.replace(/\b(undefined|null|never)\[\]/g, 'any[]');
            if (/^(null|undefined|never)$/.test(typeText)) typeText = 'any';
          }
          const safe = /^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name);
          members.push(`${safe}?: ${typeText};`);
        }
        found.set(`${sf.fileName}#${decl.name.text}`, `{ ${members.join(' ')} }`);
      }
    }
  }
  return found;
}


/** Name of a destructured property, or null for a computed one. */
function bindingName(el) {
  const key = el.propertyName ?? el.name;
  return ts.isIdentifier(key) || ts.isStringLiteral(key) ? key.text : null;
}

/**
 * Make the generated declarations as loose as plain JS is, by editing the text (keeps comments):
 * - every parameter optional, and every prop of a parameter's type literal; a destructured
 *   name TypeScript left out of the type (it types `{ a = 1, b } = {}` from the default and
 *   drops `b`) is added as `b?: any`;
 * - a literal type from a default (`max = MAX` → `max?: 255`) widened to number/string/boolean;
 * - an empty object type `{}` (an object built up later, like a form's values) becomes `any`.
 * Callbacks inside a parameter's type (`onChange: (v: string) => void`) keep their own
 * parameters as written: making those optional would reject apps' typed callbacks.
 */
export function loosen(text, fileName = 'x.d.ts') {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const edits = []; // { start, end, text }
  const insert = (at, t) => edits.push({ start: at, end: at, text: t });
  const filled = new Set(); // type literals that get names added (not turned into `any`)
  const widen = (type) => {
    if (!type || !ts.isLiteralTypeNode(type)) return;
    const lit = type.literal;
    const to = ts.isNumericLiteral(lit) || (ts.isPrefixUnaryExpression(lit) && ts.isNumericLiteral(lit.operand)) ? 'number'
      : ts.isStringLiteral(lit) || ts.isNoSubstitutionTemplateLiteral(lit) ? 'string'
      : lit.kind === ts.SyntaxKind.TrueKeyword || lit.kind === ts.SyntaxKind.FalseKeyword ? 'boolean' : null;
    if (to) edits.push({ start: type.getStart(sf), end: type.end, text: to });
  };
  const visit = (node, inParamType) => {
    if (ts.isParameter(node) && !inParamType && !ts.isIndexSignatureDeclaration(node.parent) && !ts.isSetAccessorDeclaration(node.parent)
        && !node.dotDotDotToken && !node.initializer && !(ts.isIdentifier(node.name) && node.name.text === 'this')) {
      if (!node.questionToken) insert(node.name.end, '?');
      widen(node.type);
      if (node.type && ts.isTypeLiteralNode(node.type)) {
        const have = new Set();
        for (const m of node.type.members) {
          if (ts.isPropertySignature(m)) {
            if (m.name && (ts.isIdentifier(m.name) || ts.isStringLiteral(m.name))) have.add(m.name.text);
            if (!m.questionToken) insert(m.name.end, '?');
            widen(m.type);
          }
        }
        if (ts.isObjectBindingPattern(node.name)) {
          const missing = node.name.elements
            .filter((el) => !el.dotDotDotToken)
            .map(bindingName)
            .filter((n) => n && !have.has(n));
          if (missing.length) {
            filled.add(node.type);
            const names = missing.map((n) => (/^[A-Za-z_$][\w$]*$/.test(n) ? n : JSON.stringify(n)) + '?: any;');
            const close = node.type.end - 1;
            const lineStart = text.lastIndexOf('\n', close) + 1;
            const multiLine = /^\s*$/.test(text.slice(lineStart, close));
            insert(multiLine ? lineStart : close, multiLine
              ? names.map((n) => text.slice(lineStart, close) + '    ' + n + '\n').join('')
              : ' ' + names.join(' ') + ' ');
          }
        }
      }
    }
    if (ts.isTypeLiteralNode(node) && node.members.length === 0 && !filled.has(node)) {
      edits.push({ start: node.getStart(sf), end: node.end, text: 'any' });
    }
    const childInParam = inParamType || (ts.isParameter(node) && !!node.type);
    ts.forEachChild(node, (child) => visit(child, childInParam && child !== node.name ? true : inParamType));
  };
  visit(sf, false);
  edits.sort((x, y) => y.start - x.start || y.end - x.end);
  let out = text;
  for (const e of edits) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}

const HEADER = '// Generated by `npm run types` from the JS source. Do not edit by hand.\n';

const FORWARD_REF = /export (declare )?const (\w+): import\("react"\)\.ForwardRefExoticComponent<import\("react"\)\.RefAttributes<([^>]+)>>;/g;

/** Build every declaration file in memory: Map(path with '/' → text). Throws on emit errors. */
export function buildTypes() {
  const entries = jsEntries();
  const program = ts.createProgram(entries.map((e) => P.join(root, e.src)), options);
  const refs = forwardRefProps(program);
  const files = new Map();
  const result = program.emit(undefined, (fileName, text) => {
    fileName = slash(fileName);
    if (!fileName.endsWith('.d.ts')) return;
    const srcBase = P.join(root, P.relative(outDir, fileName)).replace(/\.d\.ts$/, '');
    text = text.replace(FORWARD_REF, (whole, dec = '', name, el) => {
      const props = refs.get(`${srcBase}.jsx#${name}`) ?? refs.get(`${srcBase}.js#${name}`);
      return props ? `export ${dec}const ${name}: import("react").ForwardRefExoticComponent<${props} & import("react").RefAttributes<${el}>>;` : whole;
    });
    // A forwardRef component left like this would accept no props at all.
    const left = text.match(/const (\w+): import\("react"\)\.ForwardRefExoticComponent<import\("react"\)\.RefAttributes</);
    if (left) throw new Error(`${P.relative(root, fileName)}: no props found for forwardRef component ${left[1]} (write it as \`export const ${left[1]} = forwardRef(function ${left[1]}({ …props }, ref) {…})\`, or declare it in typed/)`);
    files.set(fileName, loosen(text, fileName));
  }, undefined, true);
  const errors = result.diagnostics.filter((d) => d.category === ts.DiagnosticCategory.Error);
  if (errors.length) {
    const host = { getCanonicalFileName: (f) => f, getCurrentDirectory: () => root, getNewLine: () => '\n' };
    throw new Error('Declaration emit failed:\n' + ts.formatDiagnostics(errors, host));
  }
  for (const e of entries) {
    const typed = typedFileFor(e.sub);
    if (!fs.existsSync(typed)) continue;
    const typedText = fs.readFileSync(typed, 'utf8').replace(/\r\n/g, '\n');
    const typedRel = P.relative(root, typed);
    const copy = `${outDir}/${typedRel}`;
    files.set(copy, `// Copied from ${typedRel} by \`npm run types\`. Edit that file, not this one.\n` + typedText);
    const entryFile = P.join(root, typesPathFor(e.src));
    let rel = P.relative(P.dirname(entryFile), copy).replace(/\.d\.ts$/, '.js');
    if (!rel.startsWith('.')) rel = './' + rel;
    const names = [...exportedNames(typedText)];
    // Named re-exports, not `export *`: a name in two `export *` lines is ambiguous and the first one wins.
    files.set(entryFile, withoutNames(files.get(entryFile), new Set(names))
      + `// Hand-written types (${typedRel}) win for the names they declare.\nexport { ${names.join(', ')} } from '${rel}';\n`);
  }
  for (const [file, text] of files) {
    if (!file.startsWith(`${outDir}/typed/`)) files.set(file, HEADER + text.replace(/^\n+/, ''));
  }
  return files;
}

/** typed/<entry>.d.ts: the hand-written declarations for an entry ('.' → typed/index.d.ts, './server/drive' → typed/server/drive.d.ts). */
export function typedFileFor(sub) {
  return `${root}/typed/${sub === '.' ? 'index' : sub.replace(/^\.\//, '')}.d.ts`;
}

const hasExport = (node) => ts.getCombinedModifierFlags?.(node) & ts.ModifierFlags.Export
  || node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);

/** Names a declaration file exports (values and types). */
export function exportedNames(text) {
  const sf = ts.createSourceFile('x.d.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const names = new Set();
  for (const st of sf.statements) {
    if (ts.isExportDeclaration(st) && st.exportClause && ts.isNamedExports(st.exportClause)) {
      for (const el of st.exportClause.elements) names.add(el.name.text);
    } else if (ts.isVariableStatement(st) && hasExport(st)) {
      for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) names.add(d.name.text);
    } else if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isInterfaceDeclaration(st)
        || ts.isTypeAliasDeclaration(st) || ts.isEnumDeclaration(st)) && st.name && hasExport(st)) {
      names.add(st.name.text);
    }
  }
  return names;
}

/** A generated declaration file with the given exports taken out (their re-exports and their own declarations). */
export function withoutNames(text, names) {
  const sf = ts.createSourceFile('x.d.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const edits = []; // [start, end, replacement]
  for (const st of sf.statements) {
    if (ts.isExportDeclaration(st) && st.exportClause && ts.isNamedExports(st.exportClause)) {
      const keep = st.exportClause.elements.filter((el) => !names.has(el.name.text));
      if (keep.length === st.exportClause.elements.length) continue;
      if (!keep.length) { edits.push([st.getFullStart(), st.end, '']); continue; }
      edits.push([st.exportClause.getStart(sf), st.exportClause.end, `{ ${keep.map((el) => el.getText(sf)).join(', ')} }`]);
    } else if (ts.isVariableStatement(st) && hasExport(st)) {
      if (st.declarationList.declarations.every((d) => ts.isIdentifier(d.name) && names.has(d.name.text))) edits.push([st.getFullStart(), st.end, '']);
      else if (st.declarationList.declarations.some((d) => ts.isIdentifier(d.name) && names.has(d.name.text))) {
        throw new Error(`can't take ${st.declarationList.declarations.map((d) => d.name.getText(sf)).join(', ')} apart: some are hand-written in typed/`);
      }
    } else if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isInterfaceDeclaration(st)
        || ts.isTypeAliasDeclaration(st) || ts.isEnumDeclaration(st)) && st.name && hasExport(st) && names.has(st.name.text)) {
      edits.push([st.getFullStart(), st.end, '']);
    }
  }
  edits.sort((a, b) => b[0] - a[0]);
  let out = text;
  for (const [s, e, r] of edits) out = out.slice(0, s) + r + out.slice(e);
  return out.replace(/\n*$/, '\n');
}

function listDts(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((d) => d.isFile() && d.name.endsWith('.d.ts'))
    .map((d) => slash(path.join(d.parentPath ?? d.path, d.name)));
}

/** Problems with types/ and package.json, in plain words (empty = all good). */
export function checkTypes(files = buildTypes()) {
  const problems = [];
  for (const [file, text] of files) {
    const rel = P.relative(root, file);
    if (!fs.existsSync(file)) problems.push(`${rel} is missing`);
    else if (fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') !== text) problems.push(`${rel} is out of date`);
  }
  for (const file of listDts(outDir)) {
    if (!files.has(file)) problems.push(`${P.relative(root, file)} is left over (its source is gone)`);
  }
  const wanted = new Set(jsEntries().map((e) => typedFileFor(e.sub)));
  for (const file of listDts(`${root}/typed`)) {
    if (!wanted.has(file)) problems.push(`${P.relative(root, file)} matches no entry in package.json exports (typed/index.d.ts is "@mn/blocks", typed/server/drive.d.ts is "@mn/blocks/server/drive")`);
  }
  for (const e of jsEntries()) {
    const want = typesPathFor(e.src);
    if (e.types !== want) problems.push(`package.json exports["${e.sub}"] needs "types": "${want}" before "default"`);
  }
  return problems;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = buildTypes();
  if (process.argv.includes('--check')) {
    const problems = checkTypes(files);
    if (problems.length) {
      console.error('types/ is stale. Run `npm run types`.\n  ' + problems.join('\n  '));
      process.exit(1);
    }
    console.log(`types/ is current (${files.size} files).`);
  } else {
    fs.rmSync(outDir, { recursive: true, force: true });
    for (const [file, text] of files) {
      fs.mkdirSync(P.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    }
    console.log(`Wrote ${files.size} files to types/.`);
  }
}
