// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import ts from 'typescript';

interface ExtractedDependency {
  specifier: string;
  resolvedPath: string | null;
  kind: 'import' | 'reexport' | 'dynamic-import' | 'import-equals';
  isTypeOnly: boolean;
  line: number;
}

const PROJECT_ROOT = process.cwd();

interface TsPathRule {
  prefix: string;
  suffix: string;
  targets: string[];
}

function loadTsPathRules(rootDir: string): { baseUrl: string; rules: TsPathRule[] } {
  const tsconfigPath = path.join(rootDir, 'tsconfig.json');
  if (!fs.existsSync(tsconfigPath)) {
    return { baseUrl: rootDir, rules: [] };
  }
  const configFile = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
  if (configFile.error || !configFile.config) {
    return { baseUrl: rootDir, rules: [] };
  }
  const compilerOptions = (configFile.config.compilerOptions ?? {}) as {
    baseUrl?: string;
    paths?: Record<string, string[]>;
  };
  const baseUrl = compilerOptions.baseUrl
    ? path.resolve(rootDir, compilerOptions.baseUrl)
    : rootDir;
  const rawPaths = compilerOptions.paths ?? {};
  const rules: TsPathRule[] = [];
  for (const [pattern, targets] of Object.entries(rawPaths)) {
    if (!Array.isArray(targets)) continue;
    const starIndex = pattern.indexOf('*');
    if (starIndex === -1) {
      rules.push({ prefix: pattern, suffix: '', targets });
    } else {
      rules.push({
        prefix: pattern.slice(0, starIndex),
        suffix: pattern.slice(starIndex + 1),
        targets,
      });
    }
  }
  return { baseUrl, rules };
}

const TS_PATH_CONFIG = loadTsPathRules(PROJECT_ROOT);

function probeFileCandidate(candidate: string): string | null {
  const probes = [
    candidate,
    `${candidate}.ts`,
    `${candidate}.tsx`,
    path.join(candidate, 'index.ts'),
    path.join(candidate, 'index.tsx'),
  ];
  for (const probe of probes) {
    if (fs.existsSync(probe) && fs.statSync(probe).isFile()) {
      return probe;
    }
  }
  return null;
}

function isTsAliasSpecifier(specifier: string): boolean {
  return TS_PATH_CONFIG.rules.some(
    (rule) =>
      specifier.startsWith(rule.prefix) &&
      specifier.endsWith(rule.suffix) &&
      specifier.length >= rule.prefix.length + rule.suffix.length
  );
}

function resolveModuleTarget(fromFile: string, specifier: string): string | null {
  if (specifier.startsWith('.')) {
    const candidate = path.resolve(path.dirname(fromFile), specifier);
    return probeFileCandidate(candidate) ?? candidate;
  }

  for (const rule of TS_PATH_CONFIG.rules) {
    if (
      specifier.startsWith(rule.prefix) &&
      specifier.endsWith(rule.suffix) &&
      specifier.length >= rule.prefix.length + rule.suffix.length
    ) {
      const matched = specifier.slice(rule.prefix.length, specifier.length - rule.suffix.length);
      let firstCandidate: string | null = null;
      for (const target of rule.targets) {
        const mapped = target.includes('*') ? target.replace('*', matched) : target;
        const candidate = path.resolve(TS_PATH_CONFIG.baseUrl, mapped);
        if (!firstCandidate) firstCandidate = candidate;
        const hit = probeFileCandidate(candidate);
        if (hit) return hit;
      }
      return firstCandidate;
    }
  }

  return null;
}

export function extractAstDependencies(filePath: string, sourceText: string): ExtractedDependency[] {
  const scriptKind = filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true, scriptKind);
  const deps: ExtractedDependency[] = [];

  const getLine = (node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      const isTypeOnly = Boolean(
        clause &&
          (clause.isTypeOnly ||
            (!clause.name &&
              clause.namedBindings &&
              ts.isNamedImports(clause.namedBindings) &&
              clause.namedBindings.elements.length > 0 &&
              clause.namedBindings.elements.every((el) => el.isTypeOnly)))
      );
      const specifier = node.moduleSpecifier.text;
      deps.push({
        specifier,
        resolvedPath: resolveModuleTarget(filePath, specifier),
        kind: 'import',
        isTypeOnly,
        line: getLine(node),
      });
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const isTypeOnly = Boolean(
        node.isTypeOnly ||
          (node.exportClause &&
            ts.isNamedExports(node.exportClause) &&
            node.exportClause.elements.length > 0 &&
            node.exportClause.elements.every((el) => el.isTypeOnly))
      );
      const specifier = node.moduleSpecifier.text;
      deps.push({
        specifier,
        resolvedPath: resolveModuleTarget(filePath, specifier),
        kind: 'reexport',
        isTypeOnly,
        line: getLine(node),
      });
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const firstArg = node.arguments[0];
      if (firstArg && ts.isStringLiteral(firstArg)) {
        const specifier = firstArg.text;
        deps.push({
          specifier,
          resolvedPath: resolveModuleTarget(filePath, specifier),
          kind: 'dynamic-import',
          isTypeOnly: false,
          line: getLine(node),
        });
      }
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      const expr = node.moduleReference.expression;
      if (ts.isStringLiteral(expr)) {
        const specifier = expr.text;
        deps.push({
          specifier,
          resolvedPath: resolveModuleTarget(filePath, specifier),
          kind: 'import-equals',
          isTypeOnly: Boolean(node.isTypeOnly),
          line: getLine(node),
        });
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sf);
  return deps;
}

function collectSourceFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(fullPath));
    } else if ((entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) && !entry.name.endsWith('.d.ts')) {
      results.push(fullPath);
    }
  }
  return results.sort();
}

/**
 * Architectural & Downward Dependency Invariant Verification (AST-based).
 * Uses the TypeScript compiler API to inspect imports, type-only imports,
 * re-exports, and dynamic imports across pure calculation, state, service,
 * infrastructure lib, and hook layers.
 */
describe('ARCHITECTURE Contract & Dependency Invariants', () => {
  const rootDir = process.cwd();
  const srcRoot = path.join(rootDir, 'src');

  // Explicitly documented exceptions only — every entry requires a clear reason.
  const DOCUMENTED_LAYER_EXCEPTIONS = new Map<string, Set<string>>([
    // Type-only persistence record interfaces shared with hooks (erased at compile time; zero runtime dependency)
    ['src/utils/fitnessBackupDb.ts', new Set(['type:../hooks/useFitnessBackups', 'type:../hooks/useFitnessData'])],
    // Calendar status helper resolves pure semantic hex constants from tokens.ts (no React/UI import)
    ['src/utils/calendarHelpers.ts', new Set(['../styles/tokens'])],
  ]);

  const FORBIDDEN_UI_PACKAGES = new Set(['react', 'react-dom', 'motion', 'motion/react', 'lucide-react']);

  function isForbiddenUiOrAppTarget(resolvedPath: string | null, specifier: string): boolean {
    if (FORBIDDEN_UI_PACKAGES.has(specifier) || specifier.startsWith('react/') || specifier.startsWith('react-dom/')) {
      return true;
    }
    if (!resolvedPath) return false;
    const relTarget = path.relative(srcRoot, resolvedPath).replace(/\\/g, '/');
    return (
      relTarget.startsWith('components/') ||
      relTarget.startsWith('hooks/') ||
      relTarget.startsWith('context/') ||
      relTarget.startsWith('styles/') ||
      relTarget === 'App.tsx'
    );
  }

  describe('1. Downward Layer Isolation Across utils, state, services, and lib (TypeScript AST)', () => {
    const isolatedLayers = ['src/utils', 'src/state', 'src/services', 'src/lib'];
    const filesToAudit = isolatedLayers.flatMap((layer) => collectSourceFiles(path.join(rootDir, layer)));

    it('audits all files in src/utils/, src/state/, src/services/, and src/lib/', () => {
      expect(filesToAudit.length).toBeGreaterThan(20);
    });

    filesToAudit.forEach((fullPath) => {
      const relPath = path.relative(rootDir, fullPath).replace(/\\/g, '/');

      it(`${relPath} respects downward dependency boundaries`, () => {
        const content = fs.readFileSync(fullPath, 'utf8');
        const deps = extractAstDependencies(fullPath, content);
        const exceptions = DOCUMENTED_LAYER_EXCEPTIONS.get(relPath);

        const violations: string[] = [];
        for (const dep of deps) {
          const exceptionKey = dep.isTypeOnly ? `type:${dep.specifier}` : dep.specifier;
          if (exceptions?.has(exceptionKey)) {
            continue;
          }

          if (isForbiddenUiOrAppTarget(dep.resolvedPath, dep.specifier)) {
            violations.push(
              `${relPath}:${dep.line} (${dep.kind}${dep.isTypeOnly ? ' type-only' : ''}) -> "${dep.specifier}"`
            );
          }
        }

        expect(
          violations,
          `Forbidden layer dependency detected:\n${violations.join('\n')}`
        ).toEqual([]);
      });
    });

    it('prevents src/hooks/ from importing React UI component barrels or screen components', () => {
      const hookFiles = collectSourceFiles(path.join(rootDir, 'src/hooks'));
      expect(hookFiles.length).toBeGreaterThan(5);

      const violations: string[] = [];
      for (const fullPath of hookFiles) {
        const relPath = path.relative(rootDir, fullPath).replace(/\\/g, '/');
        const deps = extractAstDependencies(fullPath, fs.readFileSync(fullPath, 'utf8'));
        for (const dep of deps) {
          if (!dep.resolvedPath) continue;
          const relTarget = path.relative(srcRoot, dep.resolvedPath).replace(/\\/g, '/');
          if (relTarget.startsWith('components/')) {
            violations.push(`${relPath}:${dep.line} (${dep.kind}) -> "${dep.specifier}"`);
          }
        }
      }

      expect(violations, `Hooks must not import UI components:\n${violations.join('\n')}`).toEqual([]);
    });

    it('detects multiline imports, type-only imports, re-exports, and dynamic imports via AST', () => {
      const syntheticSource = [
        'import type {',
        '  CardProps',
        "} from '../components/ui';",
        'import {',
        '  Button,',
        '  Badge',
        "} from '../components/ui';",
        "export { showToast } from '../components/ui/Toast';",
        "const loadView = () => import('../components/HistoryView');",
      ].join('\n');

      const fakePath = path.join(rootDir, 'src/utils/__synthetic__.ts');
      const deps = extractAstDependencies(fakePath, syntheticSource);

      expect(deps).toHaveLength(4);
      expect(deps[0]).toMatchObject({ specifier: '../components/ui', kind: 'import', isTypeOnly: true });
      expect(deps[1]).toMatchObject({ specifier: '../components/ui', kind: 'import', isTypeOnly: false });
      expect(deps[2]).toMatchObject({ specifier: '../components/ui/Toast', kind: 'reexport', isTypeOnly: false });
      expect(deps[3]).toMatchObject({ specifier: '../components/HistoryView', kind: 'dynamic-import', isTypeOnly: false });
    });
  });

  describe('2. ARCHITECTURE.md Referenced Files Validation', () => {
    it('verifies that all primary source and test paths referenced in ARCHITECTURE.md exist on disk', () => {
      const archPath = path.join(rootDir, 'ARCHITECTURE.md');
      expect(fs.existsSync(archPath)).toBe(true);

      const content = fs.readFileSync(archPath, 'utf8');

      const pathRegex = /(src\/[a-zA-Z0-9_\-\.\/]+\.(?:tsx|ts|jsx|js|json))\b|(\.github\/workflows\/[a-zA-Z0-9_\-\.]+\.yml)\b|(android\/app\/build\.gradle)\b|(firestore\.rules)\b|(security_spec\.md)\b/g;
      const matches = new Set<string>();
      let match: RegExpExecArray | null;

      while ((match = pathRegex.exec(content)) !== null) {
        matches.add(match[0]);
      }

      expect(matches.size).toBeGreaterThan(15);

      matches.forEach(filePath => {
        const fullPath = path.join(rootDir, filePath);
        expect(
          fs.existsSync(fullPath),
          `Referenced file in ARCHITECTURE.md does not exist: ${filePath}`
        ).toBe(true);
      });
    });
  });

  describe('3. Acyclic Dependency Verification for Extracted Modules', () => {
    it('enforces zero runtime or type-only circular dependencies across src/utils (except documented type bridge) and src/hooks/sync', () => {
      const targetFiles = [
        ...collectSourceFiles(path.join(srcRoot, 'utils')),
        ...collectSourceFiles(path.join(srcRoot, 'hooks', 'sync')),
      ];
      const fileSet = new Set(targetFiles);
      const graph = new Map<string, string[]>();

      for (const file of targetFiles) {
        const relFile = path.relative(rootDir, file).replace(/\\/g, '/');
        const exceptions = DOCUMENTED_LAYER_EXCEPTIONS.get(relFile);
        const deps = extractAstDependencies(file, fs.readFileSync(file, 'utf8'));
        const edges: string[] = [];
        for (const dep of deps) {
          if (!dep.resolvedPath || !fileSet.has(dep.resolvedPath)) continue;
          const token = dep.isTypeOnly ? `type:${dep.specifier}` : dep.specifier;
          if (exceptions?.has(token)) continue;
          edges.push(dep.resolvedPath);
        }
        graph.set(file, [...new Set(edges)]);
      }

      const color = new Map<string, number>();
      const stack: string[] = [];
      const cycles: string[] = [];

      const dfs = (node: string) => {
        color.set(node, 1);
        stack.push(node);
        for (const next of graph.get(node) ?? []) {
          const state = color.get(next) ?? 0;
          if (state === 1) {
            const start = stack.indexOf(next);
            cycles.push(
              stack
                .slice(start)
                .concat(next)
                .map((p) => path.relative(rootDir, p).replace(/\\/g, '/'))
                .join(' -> ')
            );
          } else if (state === 0) {
            dfs(next);
          }
        }
        stack.pop();
        color.set(node, 2);
      };

      for (const file of targetFiles) {
        if ((color.get(file) ?? 0) === 0) dfs(file);
      }

      expect(cycles).toEqual([]);
    });
  });

  describe('4. UI & Feature-Level Boundary Invariants (src/components/**)', () => {
    const FEATURE_DIRS = ['dashboard', 'calendar', 'history', 'session', 'analytics', 'manage'] as const;
    type FeatureName = typeof FEATURE_DIRS[number];
    const SCREEN_TO_FEATURE = new Map<string, FeatureName>([
      ['components/Dashboard.tsx', 'dashboard'],
      ['components/Calendar.tsx', 'calendar'],
      ['components/HistoryView.tsx', 'history'],
      ['components/SessionView.tsx', 'session'],
      ['components/AnalyticsView.tsx', 'analytics'],
      ['components/ManageView.tsx', 'manage'],
    ]);
    const SCREEN_FILES = new Set(SCREEN_TO_FEATURE.keys());

    // Explicitly documented UI exceptions (format: "src/components/... -> targetRelToSrc")
    const DOCUMENTED_UI_EXCEPTIONS = new Map<string, string>([
      // Example rationale required for any entry added here.
    ]);

    function getFeatureOfRelSrc(relSrcPath: string): FeatureName | null {
      for (const feat of FEATURE_DIRS) {
        if (relSrcPath.startsWith(`components/${feat}/`)) {
          return feat;
        }
      }
      return null;
    }

    function findCycles(files: string[], edgeResolver: (file: string) => string[]): string[] {
      const graph = new Map<string, string[]>();
      for (const file of files) {
        graph.set(file, [...new Set(edgeResolver(file))]);
      }
      const color = new Map<string, number>();
      const stack: string[] = [];
      const cycles: string[] = [];

      const dfs = (node: string) => {
        color.set(node, 1);
        stack.push(node);
        for (const next of graph.get(node) ?? []) {
          const state = color.get(next) ?? 0;
          if (state === 1) {
            const start = stack.indexOf(next);
            cycles.push(
              stack
                .slice(start)
                .concat(next)
                .map((p) => path.relative(rootDir, p).replace(/\\/g, '/'))
                .join(' -> ')
            );
          } else if (state === 0) {
            dfs(next);
          }
        }
        stack.pop();
        color.set(node, 2);
      };

      for (const file of files) {
        if ((color.get(file) ?? 0) === 0) dfs(file);
      }
      return cycles;
    }

    function auditComponentViolations(
      entries: Array<{ filePath: string; sourceText: string; checkExists?: boolean }>
    ): {
      crossFeature: string[];
      leafToScreen: string[];
      unresolvedImports: string[];
    } {
      const crossFeature: string[] = [];
      const leafToScreen: string[] = [];
      const unresolvedImports: string[] = [];

      for (const { filePath, sourceText, checkExists = true } of entries) {
        const relFile = path.relative(rootDir, filePath).replace(/\\/g, '/');
        const relSrc = path.relative(srcRoot, filePath).replace(/\\/g, '/');
        const fromFeature = getFeatureOfRelSrc(relSrc) ?? SCREEN_TO_FEATURE.get(relSrc) ?? null;
        const isLeaf = getFeatureOfRelSrc(relSrc) !== null;
        const deps = extractAstDependencies(filePath, sourceText);

        for (const dep of deps) {
          const isLocalOrAlias = dep.specifier.startsWith('.') || isTsAliasSpecifier(dep.specifier);
          if (!isLocalOrAlias || !dep.resolvedPath) continue;
          const relTarget = path.relative(srcRoot, dep.resolvedPath).replace(/\\/g, '/');

          if (checkExists && (!fs.existsSync(dep.resolvedPath) || !fs.statSync(dep.resolvedPath).isFile())) {
            unresolvedImports.push(`${relFile}:${dep.line} -> "${dep.specifier}"`);
            continue;
          }

          const exceptionKey = `${relFile} -> ${relTarget}`;
          if (DOCUMENTED_UI_EXCEPTIONS.has(exceptionKey)) {
            continue;
          }

          const targetFeature = getFeatureOfRelSrc(relTarget);
          if (fromFeature && targetFeature && fromFeature !== targetFeature) {
            crossFeature.push(
              `${relFile}:${dep.line} (${fromFeature} -> ${targetFeature}) -> "${dep.specifier}"`
            );
          }

          if (isLeaf && (SCREEN_FILES.has(relTarget) || relTarget === 'App.tsx')) {
            leafToScreen.push(
              `${relFile}:${dep.line} (leaf -> screen ${relTarget}) -> "${dep.specifier}"`
            );
          }
        }
      }

      return { crossFeature, leafToScreen, unresolvedImports };
    }

    const componentFiles = collectSourceFiles(path.join(srcRoot, 'components'));

    it('ensures every SCREEN_TO_FEATURE entry maps to a real screen file on disk', () => {
      for (const relSrcScreen of SCREEN_FILES) {
        const absScreen = path.join(srcRoot, relSrcScreen);
        expect(
          fs.existsSync(absScreen) && fs.statSync(absScreen).isFile(),
          `Configured screen file does not exist: src/${relSrcScreen}`
        ).toBe(true);
      }
    });

    it('ensures every feature subdirectory under src/components/ (excluding ui/) is represented in FEATURE_DIRS and SCREEN_TO_FEATURE', () => {
      const componentsDir = path.join(srcRoot, 'components');
      const diskFeatureDirs = fs
        .readdirSync(componentsDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && entry.name !== 'ui')
        .map((entry) => entry.name)
        .sort();
      const configuredFeatures = [...FEATURE_DIRS].sort();
      expect(diskFeatureDirs).toEqual(configuredFeatures);

      const mappedFeatures = new Set(SCREEN_TO_FEATURE.values());
      for (const feat of FEATURE_DIRS) {
        expect(
          mappedFeatures.has(feat),
          `Feature directory src/components/${feat}/ has no screen entry in SCREEN_TO_FEATURE`
        ).toBe(true);
      }
    });

    it('resolves all relative and tsconfig-aliased (@/) imports across src/components/** to existing files', () => {
      const entries = componentFiles.map((filePath) => ({
        filePath,
        sourceText: fs.readFileSync(filePath, 'utf8'),
        checkExists: true,
      }));
      const { unresolvedImports } = auditComponentViolations(entries);
      expect(
        unresolvedImports,
        `Unresolved relative or aliased imports in src/components/**\n${unresolvedImports.join('\n')}`
      ).toEqual([]);
    });

    it('enforces feature isolation (no cross-feature or leaf-to-screen imports via relative or @/ paths)', () => {
      const entries = componentFiles.map((filePath) => ({
        filePath,
        sourceText: fs.readFileSync(filePath, 'utf8'),
        checkExists: false,
      }));
      const { crossFeature, leafToScreen } = auditComponentViolations(entries);

      expect(
        crossFeature,
        `Forbidden cross-feature imports detected:\n${crossFeature.join('\n')}`
      ).toEqual([]);
      expect(
        leafToScreen,
        `Forbidden leaf-to-screen imports detected:\n${leafToScreen.join('\n')}`
      ).toEqual([]);
    });

    it('enforces zero runtime or type-only circular dependencies across src/components/**', () => {
      const fileSet = new Set(componentFiles);
      const cycles = findCycles(componentFiles, (file) => {
        const deps = extractAstDependencies(file, fs.readFileSync(file, 'utf8'));
        return deps
          .map((d) => d.resolvedPath)
          .filter((p): p is string => Boolean(p && fileSet.has(p)));
      });

      expect(
        cycles,
        `Circular dependencies detected in src/components/**:\n${cycles.join('\n')}`
      ).toEqual([]);
    });

    it('detects synthetic cross-feature, leaf-to-screen, unresolved, and circular dependencies for relative and @/ aliases', () => {
      const synthHistoryLeaf = path.join(srcRoot, 'components/history/__syntheticLeaf__.tsx');
      const synthSessionScreen = path.join(srcRoot, 'components/SessionView.tsx');
      const synthDashboardScreen = path.join(srcRoot, 'components/Dashboard.tsx');
      const synthCalendarScreen = path.join(srcRoot, 'components/Calendar.tsx');
      const synthMissing = path.join(srcRoot, 'components/dashboard/__syntheticMissing__.tsx');

      const result = auditComponentViolations([
        {
          filePath: synthHistoryLeaf,
          sourceText: [
            "import { SessionExerciseCard } from '../session/SessionExerciseCard';",
            "import { HistoryView } from '../HistoryView';",
            "import { AnalyticsCard } from '@/src/components/analytics/SomeCard';",
            "import { Dashboard } from '@/src/components/Dashboard';",
          ].join('\n'),
          checkExists: false,
        },
        {
          filePath: synthSessionScreen,
          sourceText: "import type { HistoryTabState } from './history/HistorySessionsSection';",
          checkExists: false,
        },
        {
          filePath: synthDashboardScreen,
          sourceText: "import { CalendarDayDetailPanel } from '@/src/components/calendar/CalendarDayDetailPanel';",
          checkExists: false,
        },
        {
          filePath: synthCalendarScreen,
          sourceText: "import { HistorySessionDetail } from './history/HistorySessionDetail';",
          checkExists: false,
        },
        {
          filePath: synthMissing,
          sourceText: [
            "import { MissingWidget } from './DoesNotExist';",
            "import { MissingAlias } from '@/src/components/session/MissingAlias';",
          ].join('\n'),
          checkExists: true,
        },
      ]);

      expect(result.crossFeature).toHaveLength(5);
      expect(result.crossFeature[0]).toContain('history -> session');
      expect(result.crossFeature[1]).toContain('history -> analytics');
      expect(result.crossFeature[2]).toContain('session -> history');
      expect(result.crossFeature[3]).toContain('dashboard -> calendar');
      expect(result.crossFeature[4]).toContain('calendar -> history');
      expect(result.leafToScreen).toHaveLength(2);
      expect(result.leafToScreen[0]).toContain('leaf -> screen components/HistoryView.tsx');
      expect(result.leafToScreen[1]).toContain('leaf -> screen components/Dashboard.tsx');
      expect(result.unresolvedImports).toHaveLength(2);
      expect(result.unresolvedImports[0]).toContain('DoesNotExist');
      expect(result.unresolvedImports[1]).toContain('MissingAlias');

      // Synthetic cycle detection (including type-only edge via @/ alias)
      const nodeA = path.join(srcRoot, 'components/history/__cycA__.ts');
      const nodeB = path.join(srcRoot, 'components/history/__cycB__.ts');
      const synthEdges = new Map<string, string[]>([
        [nodeA, [nodeB]],
        [nodeB, [nodeA]],
      ]);
      const synthCycles = findCycles([nodeA, nodeB], (f) => synthEdges.get(f) ?? []);
      expect(synthCycles).toHaveLength(1);
      expect(synthCycles[0]).toContain('__cycA__.ts -> src/components/history/__cycB__.ts -> src/components/history/__cycA__.ts');
    });

    it('detects synthetic Manage cross-feature, leaf-to-screen, unresolved, and circular dependencies (relative and @/ aliases)', () => {
      const synthManageLeaf = path.join(srcRoot, 'components/manage/__syntheticManageLeaf__.tsx');
      const synthManageScreen = path.join(srcRoot, 'components/ManageView.tsx');
      const synthManageMissing = path.join(srcRoot, 'components/manage/__syntheticManageMissing__.tsx');

      const result = auditComponentViolations([
        {
          filePath: synthManageLeaf,
          sourceText: [
            "import { SessionHeaderBar } from '../session/SessionHeaderBar';",
            "import { HistorySessionsSection } from '@/src/components/history/HistorySessionsSection';",
            "import { ManageView } from '../ManageView';",
            "import { Dashboard } from '@/src/components/Dashboard';",
          ].join('\n'),
          checkExists: false,
        },
        {
          filePath: synthManageScreen,
          sourceText: [
            "import { DashboardBodyWeightSection } from './dashboard/DashboardBodyWeightSection';",
            "import { CalendarDayDetailPanel } from '@/src/components/calendar/CalendarDayDetailPanel';",
          ].join('\n'),
          checkExists: false,
        },
        {
          filePath: synthManageMissing,
          sourceText: [
            "import { MissingManageHelper } from './MissingManageHelper';",
            "import { MissingManageAlias } from '@/src/components/manage/MissingManageAlias';",
          ].join('\n'),
          checkExists: true,
        },
      ]);

      expect(result.crossFeature).toHaveLength(4);
      expect(result.crossFeature[0]).toContain('manage -> session');
      expect(result.crossFeature[1]).toContain('manage -> history');
      expect(result.crossFeature[2]).toContain('manage -> dashboard');
      expect(result.crossFeature[3]).toContain('manage -> calendar');
      expect(result.leafToScreen).toHaveLength(2);
      expect(result.leafToScreen[0]).toContain('leaf -> screen components/ManageView.tsx');
      expect(result.leafToScreen[1]).toContain('leaf -> screen components/Dashboard.tsx');
      expect(result.unresolvedImports).toHaveLength(2);
      expect(result.unresolvedImports[0]).toContain('MissingManageHelper');
      expect(result.unresolvedImports[1]).toContain('MissingManageAlias');

      const nodeA = path.join(srcRoot, 'components/manage/__cycManageA__.ts');
      const nodeB = path.join(srcRoot, 'components/manage/__cycManageB__.ts');
      const synthEdges = new Map<string, string[]>([
        [nodeA, [nodeB]],
        [nodeB, [nodeA]],
      ]);
      const synthCycles = findCycles([nodeA, nodeB], (f) => synthEdges.get(f) ?? []);
      expect(synthCycles).toHaveLength(1);
      expect(synthCycles[0]).toContain('__cycManageA__.ts -> src/components/manage/__cycManageB__.ts -> src/components/manage/__cycManageA__.ts');
    });

    it('detects real cross-layer @/ alias imports in extractAstDependencies', () => {
      const fakeUtilsFile = path.join(srcRoot, 'utils/__syntheticAlias__.ts');
      const deps = extractAstDependencies(
        fakeUtilsFile,
        "import { Button } from '@/src/components/ui/Button';"
      );
      expect(deps).toHaveLength(1);
      expect(deps[0].resolvedPath).toBe(path.join(srcRoot, 'components/ui/Button.tsx'));
      expect(isForbiddenUiOrAppTarget(deps[0].resolvedPath, deps[0].specifier)).toBe(true);
    });
  });
});
