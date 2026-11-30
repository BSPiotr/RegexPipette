// Ported from SillyTavern public/scripts/macros/engine/MacroParser.js
// at commit c96a1d0c6a8fccf458591829146f9df4acea4d9f (1.19.1, staging).
// SillyTavern is AGPL-3.0. The grammar is kept as in the source.

import { CstParser, type CstNode, type ILexingError, type IRecognitionException } from 'chevrotain';
import { getMacroLexer, lexerDefinition, Tokens } from './lexer.ts';

export interface ParseResult {
    cst: CstNode | null;
    lexingErrors: ILexingError[];
    parserErrors: IRecognitionException[];
}

class MacroParserImpl extends CstParser {
    document!: () => CstNode;
    macro!: () => CstNode;
    macroBody!: () => CstNode;
    variableExpr!: () => CstNode;
    variableOperator!: () => CstNode;
    variableValue!: () => CstNode;
    arguments!: () => CstNode;
    argument!: () => CstNode;
    argumentAllowingColons!: () => CstNode;

    constructor() {
        super(lexerDefinition, {
            traceInitPerf: false,
            nodeLocationTracking: 'full',
            recoveryEnabled: true,
        });

        // Chevrotain's documented style for grammar rules.
        // eslint-disable-next-line @typescript-eslint/no-this-alias
        const $ = this;

        $.document = $.RULE('document', () => {
            $.MANY(() => {
                $.OR([
                    { ALT: () => $.CONSUME(Tokens.Plaintext, { LABEL: 'plaintext' }) },
                    { ALT: () => $.CONSUME(Tokens.PlaintextOpenBrace, { LABEL: 'plaintext' }) },
                    { ALT: () => $.SUBRULE($.macro) },
                    { ALT: () => $.CONSUME(Tokens.Macro.Start, { LABEL: 'plaintext' }) },
                ]);
            });
        });

        $.macro = $.RULE('macro', () => {
            $.CONSUME(Tokens.Macro.Start);
            $.MANY(() => {
                $.OR1([
                    { ALT: () => $.CONSUME(Tokens.Macro.Flags, { LABEL: 'flags' }) },
                    { ALT: () => $.CONSUME(Tokens.Macro.FilterFlag, { LABEL: 'flags' }) },
                ]);
            });
            $.OR([{ ALT: () => $.SUBRULE($.variableExpr) }, { ALT: () => $.SUBRULE($.macroBody) }]);
            $.CONSUME(Tokens.Macro.End);
        });

        $.macroBody = $.RULE('macroBody', () => {
            $.OR2([
                { ALT: () => $.CONSUME(Tokens.Macro.DoubleSlash, { LABEL: 'Macro.identifier' }) },
                { ALT: () => $.CONSUME(Tokens.Macro.Identifier, { LABEL: 'Macro.identifier' }) },
            ]);
            $.OPTION(() => $.SUBRULE($.arguments));
        });

        $.variableExpr = $.RULE('variableExpr', () => {
            $.OR3([
                { ALT: () => $.CONSUME(Tokens.Var.LocalPrefix, { LABEL: 'Var.scope' }) },
                { ALT: () => $.CONSUME(Tokens.Var.GlobalPrefix, { LABEL: 'Var.scope' }) },
            ]);
            $.CONSUME(Tokens.Var.Identifier, { LABEL: 'Var.identifier' });
            $.OPTION2(() => $.SUBRULE($.variableOperator));
        });

        const ops = Tokens.Var.Operators;
        $.variableOperator = $.RULE('variableOperator', () => {
            $.OR4([
                { ALT: () => $.CONSUME(ops.Increment, { LABEL: 'Var.operator' }) },
                { ALT: () => $.CONSUME(ops.Decrement, { LABEL: 'Var.operator' }) },
                {
                    ALT: () => {
                        $.OR5([
                            { ALT: () => $.CONSUME(ops.NullishCoalescingEquals, { LABEL: 'Var.operator' }) },
                            { ALT: () => $.CONSUME(ops.NullishCoalescing, { LABEL: 'Var.operator' }) },
                            { ALT: () => $.CONSUME(ops.LogicalOrEquals, { LABEL: 'Var.operator' }) },
                            { ALT: () => $.CONSUME(ops.LogicalOr, { LABEL: 'Var.operator' }) },
                            { ALT: () => $.CONSUME(ops.MinusEquals, { LABEL: 'Var.operator' }) },
                            { ALT: () => $.CONSUME(ops.DoubleEquals, { LABEL: 'Var.operator' }) },
                            { ALT: () => $.CONSUME(ops.NotEquals, { LABEL: 'Var.operator' }) },
                            { ALT: () => $.CONSUME(ops.GreaterThanOrEqual, { LABEL: 'Var.operator' }) },
                            { ALT: () => $.CONSUME(ops.GreaterThan, { LABEL: 'Var.operator' }) },
                            { ALT: () => $.CONSUME(ops.LessThanOrEqual, { LABEL: 'Var.operator' }) },
                            { ALT: () => $.CONSUME(ops.LessThan, { LABEL: 'Var.operator' }) },
                            { ALT: () => $.CONSUME(ops.PlusEquals, { LABEL: 'Var.operator' }) },
                            { ALT: () => $.CONSUME(ops.Equals, { LABEL: 'Var.operator' }) },
                        ]);
                        $.SUBRULE($.variableValue, { LABEL: 'Var.value' });
                    },
                },
            ]);
        });

        $.variableValue = $.RULE('variableValue', () => {
            $.MANY2(() => {
                $.OR5([
                    { ALT: () => $.SUBRULE($.macro) },
                    { ALT: () => $.CONSUME(Tokens.Identifier) },
                    { ALT: () => $.CONSUME(Tokens.Unknown) },
                ]);
            });
        });

        $.arguments = $.RULE('arguments', () => {
            $.OR([
                {
                    ALT: () => {
                        $.CONSUME(Tokens.Args.DoubleColon, { LABEL: 'separator' });
                        $.AT_LEAST_ONE_SEP({
                            SEP: Tokens.Args.DoubleColon,
                            DEF: () => $.SUBRULE($.argument, { LABEL: 'argument' }),
                        });
                    },
                },
                {
                    ALT: () => {
                        $.OPTION(() => {
                            $.CONSUME(Tokens.Args.Colon, { LABEL: 'separator' });
                        });
                        $.SUBRULE($.argumentAllowingColons, { LABEL: 'argument' });
                    },
                    IGNORE_AMBIGUITIES: true,
                },
            ]);
        });

        const validArgumentTokens = () => [
            { ALT: () => $.SUBRULE($.macro) },
            { ALT: () => $.CONSUME(Tokens.Identifier) },
            { ALT: () => $.CONSUME(Tokens.Unknown) },
            { ALT: () => $.CONSUME(Tokens.Args.Colon) },
            { ALT: () => $.CONSUME(Tokens.Args.Equals) },
            { ALT: () => $.CONSUME(Tokens.Args.Quote) },
        ];

        $.argument = $.RULE('argument', () => {
            $.MANY(() => {
                $.OR(validArgumentTokens());
            });
        });
        $.argumentAllowingColons = $.RULE('argumentAllowingColons', () => {
            $.AT_LEAST_ONE(() => {
                $.OR([...validArgumentTokens(), { ALT: () => $.CONSUME(Tokens.Args.DoubleColon) }]);
            });
        });

        this.performSelfAnalysis();
    }

    parseDocument(input: string): ParseResult {
        if (!input) {
            return { cst: null, lexingErrors: [], parserErrors: [] };
        }
        const lexingResult = getMacroLexer().tokenize(input);
        this.input = lexingResult.tokens;
        const cst = this.document();
        return { cst, lexingErrors: lexingResult.errors, parserErrors: this.errors };
    }
}

let parserInstance: MacroParserImpl | undefined;

export function parseMacroDocument(input: string): ParseResult {
    parserInstance ??= new MacroParserImpl();
    return parserInstance.parseDocument(input);
}
