// Public API of the core package. The worker, the CLI, and the UI import from here.

export * from './model.ts';
export * from './formats/adapter.ts';
export * from './formats/json-text.ts';
export * from './formats/json-spans.ts';
export * as st from './formats/st/index.ts';
export * as lumiverse from './formats/lumiverse/index.ts';
export * as tavo from './formats/tavo/index.ts';
export { ADAPTERS, detectFormat, loadFormat, type DetectedFormat } from './formats/registry.ts';
export { FRONTENDS, type FrontendId, type FrontendInfo } from './frontends.ts';
export { runPipeline, getExecutionOrder } from './pipeline/run.ts';
export type {
    PipelineContext,
    PipelineOptions,
    PipelineResult,
    ResumeFrom,
    ScriptResult,
    ScriptStatus,
    SkipReason,
    Pass,
} from './pipeline/run.ts';
export { applyEdits, buildSourceMap, FROM_MESSAGE, spanAt, spanIndexAt } from './pipeline/sources.ts';
export type { EditPiece, SourceEdit, SourceSpan } from './pipeline/sources.ts';
export { evaluateMacros } from './pipeline/macros/engine.ts';
export { scanMacroCount, scanSuiteVariables, scanUnknownMacros, scanVariableReads, scanVariableSetters, scanVariableWrites } from './pipeline/macros/scan.ts';
export { findDependency, inspectScript, probeScript, probeScripts } from './pipeline/inspect.ts';
export type { DependencyResult, InspectResult, MatchInfo, ProbeOptions, SingleScriptOptions } from './pipeline/inspect.ts';
export type { ScannedVariable, VariableRead, VariableSetter, VariableWriteSite } from './pipeline/macros/scan.ts';
export type { RunWrite, VariableSnapshot } from './pipeline/run.ts';
export type { VariableWrite } from './pipeline/macros/env.ts';
export { SUPPORTED_MACROS } from './pipeline/macros/registry.ts';
export { regexErrorText, regexFromString } from './pipeline/regex-from-string.ts';
export { findRegexProblem, hasWholeMatchToken, missingGroups, type FindRegexProblem, type MissingGroup } from './pipeline/script-checks.ts';
export { checkRewrites, isSlower, hasGreedyLookbehind, hasSlowLookbehind, lookbehindRewrites, measureScaling, runForced, scaleLines, splitRegexString, timeScaled, SLOW_EXPONENT } from './pipeline/perf.ts';
export type { FixId, PatternRewrite, RewriteCheck, RewriteInput, ScalingResult } from './pipeline/perf.ts';
export { diffLines, fieldText, FIELD_LABELS, reviewChanges } from './review.ts';
export type { DiffLine, Review, ReviewChange, ReviewScript } from './review.ts';
export * from './library.ts';
export * from './knobs.ts';
export { parseDeclarations, parseStyleSheet, splitSelectorList, type CssDeclaration, type CssRule } from './css/parse.ts';
export { compareSpecificity, specificity, unreachableName, type Specificity } from './css/selectors.ts';
export { colorKey, formatColor, formatNumber, KEYWORDS, LENGTH_UNITS, NAMED_COLORS, parseColor, rgbToHsl, sliderRange, tokenizeValue, toHex, type LengthUnit, type Rgba, type ValueToken } from './css/values.ts';
export { endlessAnimations, findAnimations, limitLoops, type AnimationOwner, type AnimationUse, type LoopTarget } from './css/animations.ts';
export { diffText, type DiffRow, type Segment, type StepDiff } from './diff.ts';
