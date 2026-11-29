/**
 * Builds Aspen's two distributables from src/index.ts:
 *
 *   dist/aspen.min.js  esbuild bundle for plain-JS use
 *   dist/aspen.ts      one self-contained TypeScript file: drop it into a
 *                      project, or use it as the package's types
 *
 * Usage: node scripts/build.ts [js|ts]   (no argument builds both)
 *
 * The single-file TS build works from the TypeScript syntax tree, not from
 * text patterns: it follows the imports from src/index.ts, orders modules so
 * each comes after the modules it uses at runtime, removes import statements
 * and `export` keywords by their exact positions (everything else is copied
 * byte for byte, comments included), and ends with one export list that
 * mirrors index.ts. It fails on anything it can't bundle faithfully, and
 * typechecks its own output before reporting success.
 */
import { execSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { build } from "esbuild";
import ts from "typescript";

interface PublicExport {
  readonly name: string;
  readonly typeOnly: boolean;
  readonly file: string;
}

interface SourceModule {
  readonly file: string;
  readonly source: ts.SourceFile;
  /** Modules this one imports values from: they must come first. */
  readonly runtimeDependencies: readonly string[];
  /** Every module this one imports from, types included. */
  readonly dependencies: readonly string[];
}

interface TextEdit {
  readonly start: number;
  readonly end: number;
}

class BuildError extends Error {}

class AspenBuild {
  static readonly ROOT = resolve(import.meta.dirname, "..");
  static readonly ENTRY = resolve(AspenBuild.ROOT, "src/index.ts");
  static readonly OUT_DIR = resolve(AspenBuild.ROOT, "dist");

  public static display(file: string): string {
    return relative(AspenBuild.ROOT, file);
  }

  public static banner(): string {
    const packageJson = JSON.parse(
      readFileSync(resolve(AspenBuild.ROOT, "package.json"), "utf8"),
    );
    return `/**
 * Aspen: Application State Persistence Event Network @ ${packageJson.version}
 * @source ${packageJson.repository.url}
 * @license ${packageJson.license}
 * @commit ${execSync("git rev-parse --short HEAD", { cwd: AspenBuild.ROOT })
   .toString()
   .trim()}
 */`;
  }

  public static parse(file: string): ts.SourceFile {
    return ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.ESNext,
      true,
      ts.ScriptKind.TS,
    );
  }

  public static resolveRelative(from: string, specifier: string): string {
    if (specifier.startsWith(".") === false) {
      throw new BuildError(
        `${AspenBuild.display(from)} imports "${specifier}". The single-file build can only contain Aspen's own modules.`,
      );
    }
    return resolve(dirname(from), specifier);
  }

  public static specifierOf(
    node: ts.ImportDeclaration | ts.ExportDeclaration,
  ): string {
    if (
      node.moduleSpecifier === undefined ||
      ts.isStringLiteral(node.moduleSpecifier) === false
    ) {
      throw new BuildError(
        `${AspenBuild.display(node.getSourceFile().fileName)}: expected a string module specifier`,
      );
    }
    return node.moduleSpecifier.text;
  }

  /** index.ts may only re-export; its export list becomes the bundle's. */
  public static readPublicExports(): PublicExport[] {
    const found: PublicExport[] = [];
    for (const statement of AspenBuild.parse(AspenBuild.ENTRY).statements) {
      if (
        ts.isExportDeclaration(statement) === false ||
        statement.moduleSpecifier === undefined ||
        statement.exportClause === undefined ||
        ts.isNamedExports(statement.exportClause) === false
      ) {
        throw new BuildError(
          `${AspenBuild.display(AspenBuild.ENTRY)} should only re-export (export { Name } from "./file.ts"); found: ${statement.getText().slice(0, 80)}`,
        );
      }
      for (const element of statement.exportClause.elements) {
        if (element.propertyName !== undefined) {
          throw new BuildError(
            `${AspenBuild.display(AspenBuild.ENTRY)}: renamed exports (${element.getText()}) aren't supported`,
          );
        }
        let typeOnly = false;
        if (statement.isTypeOnly === true || element.isTypeOnly === true) {
          typeOnly = true;
        }
        found.push({
          name: element.name.text,
          typeOnly,
          file: AspenBuild.resolveRelative(
            AspenBuild.ENTRY,
            AspenBuild.specifierOf(statement),
          ),
        });
      }
    }
    return found;
  }

  public static isTypeOnlyImport(statement: ts.ImportDeclaration): boolean {
    const clause = statement.importClause;
    if (clause === undefined) return false;
    if (clause.phaseModifier === ts.SyntaxKind.TypeKeyword) return true;
    if (clause.name !== undefined) return false;
    if (clause.namedBindings === undefined) return false;
    if (ts.isNamedImports(clause.namedBindings) === false) return false;
    return (
      clause.namedBindings.elements.every(
        (element) => element.isTypeOnly === true,
      ) === true
    );
  }

  public static readModule(file: string): SourceModule {
    const source = AspenBuild.parse(file);
    const runtimeDependencies: string[] = [];
    const dependencies: string[] = [];
    for (const statement of source.statements) {
      if (ts.isExportDeclaration(statement) === true) {
        if (statement.moduleSpecifier !== undefined) {
          throw new BuildError(
            `${AspenBuild.display(file)}: re-exports belong in src/index.ts, not in modules`,
          );
        }
        continue;
      }
      if (ts.isImportDeclaration(statement) === false) continue;
      const target = AspenBuild.resolveRelative(
        file,
        AspenBuild.specifierOf(statement),
      );
      dependencies.push(target);
      if (AspenBuild.isTypeOnlyImport(statement) === false) {
        runtimeDependencies.push(target);
      }
    }
    return { file, source, runtimeDependencies, dependencies };
  }

  /** Every module reachable from index.ts, each after its runtime dependencies. */
  public static orderModules(roots: readonly string[]): SourceModule[] {
    const modules = new Map<string, SourceModule>();
    const pending = [...roots];
    while (pending.length > 0) {
      const file = pending.pop() as string;
      if (modules.has(file) === true) continue;
      const module = AspenBuild.readModule(file);
      modules.set(file, module);
      pending.push(...module.dependencies);
    }

    const ordered: SourceModule[] = [];
    const placed = new Set<string>();
    const visiting: string[] = [];
    function place(file: string): void {
      if (placed.has(file) === true) return;
      if (visiting.includes(file) === true) {
        throw new BuildError(
          `Runtime import cycle: ${[...visiting.slice(visiting.indexOf(file)), file].map(AspenBuild.display).join(" → ")}. One of these imports must become \`import type\`.`,
        );
      }
      visiting.push(file);
      for (const dependency of (modules.get(file) as SourceModule)
        .runtimeDependencies) {
        place(dependency);
      }
      visiting.pop();
      placed.add(file);
      ordered.push(modules.get(file) as SourceModule);
    }
    // Roots first in index.ts order, then anything only reached through types.
    for (const file of [...roots, ...modules.keys()]) {
      place(file);
    }
    return ordered;
  }

  public static topLevelNames(statement: ts.Statement): string[] {
    if (
      ts.isClassDeclaration(statement) === true ||
      ts.isFunctionDeclaration(statement) === true ||
      ts.isInterfaceDeclaration(statement) === true ||
      ts.isTypeAliasDeclaration(statement) === true ||
      ts.isEnumDeclaration(statement) === true ||
      ts.isModuleDeclaration(statement) === true
    ) {
      if (statement.name === undefined) return [];
      return [statement.name.getText()];
    }
    if (ts.isVariableStatement(statement) === true) {
      return statement.declarationList.declarations.map((declaration) =>
        declaration.name.getText(),
      );
    }
    return [];
  }

  /** One shared scope means one owner per name: fail on clashes. */
  public static declaredNames(
    modules: readonly SourceModule[],
  ): Map<string, string> {
    const owners = new Map<string, string>();
    for (const module of modules) {
      for (const statement of module.source.statements) {
        for (const name of AspenBuild.topLevelNames(statement)) {
          const owner = owners.get(name);
          if (owner !== undefined && owner !== module.file) {
            throw new BuildError(
              `"${name}" is declared at the top level of both ${AspenBuild.display(owner)} and ${AspenBuild.display(module.file)}. In one file they would collide; rename one.`,
            );
          }
          owners.set(name, module.file);
        }
      }
    }
    return owners;
  }

  /** The module's text minus its imports, export lists and export keywords. */
  public static stripModuleSyntax(module: SourceModule): string {
    const { source } = module;
    const edits: TextEdit[] = [];
    for (const statement of source.statements) {
      if (
        ts.isImportDeclaration(statement) === true ||
        ts.isExportDeclaration(statement) === true
      ) {
        edits.push({
          start: statement.getFullStart(),
          end: statement.getEnd(),
        });
        continue;
      }
      if (ts.isExportAssignment(statement) === true) {
        throw new BuildError(
          `${AspenBuild.display(module.file)}: default exports aren't supported`,
        );
      }
      if (ts.canHaveModifiers(statement) === false) continue;
      const modifiers = ts.getModifiers(statement);
      if (modifiers === undefined) continue;
      for (const modifier of modifiers) {
        if (modifier.kind === ts.SyntaxKind.DefaultKeyword) {
          throw new BuildError(
            `${AspenBuild.display(module.file)}: default exports aren't supported`,
          );
        }
        if (modifier.kind !== ts.SyntaxKind.ExportKeyword) continue;
        // Take the keyword and the space after it.
        let end = modifier.getEnd();
        while (source.text[end] === " ") end += 1;
        edits.push({ start: modifier.getStart(source), end });
      }
    }
    let text = source.text;
    for (const edit of edits.sort((left, right) => right.start - left.start)) {
      text = text.slice(0, edit.start) + text.slice(edit.end);
    }
    return text.trim();
  }

  /** Compiles the bundle on its own with the project's compiler settings. */
  public static typecheck(file: string): void {
    const config = ts.readConfigFile(
      resolve(AspenBuild.ROOT, "tsconfig.json"),
      ts.sys.readFile,
    );
    if (config.error !== undefined) {
      throw new BuildError(
        ts.flattenDiagnosticMessageText(config.error.messageText, "\n"),
      );
    }
    const diagnostics = ts.getPreEmitDiagnostics(
      ts.createProgram([file], {
        ...ts.parseJsonConfigFileContent(config.config, ts.sys, AspenBuild.ROOT)
          .options,
        noEmit: true,
        // Browser code: no Node globals in the bundle.
        types: [],
      }),
    );
    if (diagnostics.length > 0) {
      throw new BuildError(
        `${AspenBuild.display(file)} doesn't compile on its own:\n${ts.formatDiagnosticsWithColorAndContext(
          diagnostics,
          {
            getCanonicalFileName: (name) => name,
            getCurrentDirectory: () => AspenBuild.ROOT,
            getNewLine: () => "\n",
          },
        )}`,
      );
    }
  }

  /** Every name index.ts exports must be declared where it says. */
  public static ensureDeclared(
    publicExports: readonly PublicExport[],
    owners: ReadonlyMap<string, string>,
  ): void {
    for (const entry of publicExports) {
      if (owners.get(entry.name) !== entry.file) {
        throw new BuildError(
          `${AspenBuild.display(AspenBuild.ENTRY)} exports "${entry.name}" from ${AspenBuild.display(entry.file)}, which doesn't declare it at the top level`,
        );
      }
    }
  }

  public static buildTypeScript(header: string): void {
    const publicExports = AspenBuild.readPublicExports();
    const modules = AspenBuild.orderModules([
      ...new Set(publicExports.map((entry) => entry.file)),
    ]);
    AspenBuild.ensureDeclared(publicExports, AspenBuild.declaredNames(modules));

    const outFile = resolve(AspenBuild.OUT_DIR, "aspen.ts");
    writeFileSync(
      outFile,
      `${[
        header,
        ...modules.map(
          (module) =>
            `// ${AspenBuild.display(module.file)}\n\n${AspenBuild.stripModuleSyntax(module)}`,
        ),
        `export type { ${publicExports
          .filter((entry) => entry.typeOnly === true)
          .map((entry) => entry.name)
          .join(", ")} };\nexport { ${publicExports
          .filter((entry) => entry.typeOnly === false)
          .map((entry) => entry.name)
          .join(", ")} };`,
      ].join("\n\n")}\n`,
    );
    AspenBuild.typecheck(outFile);
    console.log(
      `${AspenBuild.display(outFile)}: ${modules.length} modules (${modules.map((module) => AspenBuild.display(module.file).replace("src/", "")).join(", ")}), ${publicExports.length} exports, typechecked`,
    );
  }

  public static async buildJavaScript(header: string): Promise<void> {
    const bundled = (
      await build({
        entryPoints: [AspenBuild.ENTRY],
        bundle: true,
        minify: true,
        format: "esm",
        platform: "browser",
        write: false,
      })
    ).outputFiles[0];
    if (bundled === undefined) {
      throw new BuildError("esbuild produced no output");
    }
    const outFile = resolve(AspenBuild.OUT_DIR, "aspen.min.js");
    writeFileSync(outFile, `${header}\n${bundled.text}`);
    console.log(
      `${AspenBuild.display(outFile)}: ${(bundled.contents.byteLength / 1024).toFixed(1)} KiB`,
    );
  }

  public static async main(targets: readonly string[]): Promise<void> {
    for (const target of targets) {
      if (target !== "js" && target !== "ts") {
        throw new BuildError(
          `Unknown target "${target}". Use js, ts, or nothing for both.`,
        );
      }
    }
    let buildJs = true;
    let buildTs = true;
    if (targets.length > 0) {
      buildJs = targets.includes("js");
      buildTs = targets.includes("ts");
    }

    mkdirSync(AspenBuild.OUT_DIR, { recursive: true });
    const header = AspenBuild.banner();
    if (buildJs === true) await AspenBuild.buildJavaScript(header);
    if (buildTs === true) AspenBuild.buildTypeScript(header);
  }
}

try {
  await AspenBuild.main(process.argv.slice(2));
} catch (error) {
  if (error instanceof BuildError) {
    console.error(`build failed: ${error.message}`);
    process.exit(1);
  }
  throw error;
}
