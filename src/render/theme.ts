// SillyTavern themes: the theme JSON format and how SillyTavern applies it.
// Ported from SillyTavern public/scripts/power-user.js at commit
// c96a1d0c6a8fccf458591829146f9df4acea4d9f (1.19.1, staging). AGPL-3.0.
// - applyThemeColor, :1105-1146 (colors to CSS variables)
// - applyCustomCSS, :1148 (custom_css into <style id="custom-style">)
// - applyBlurStrength, applyShadowWidth, applyFontScale, applyChatWidth, :1085-1195
// - body classes: switchUiMode :961, applyNoShadows :1024, applyAvatarStyle :1036,
//   applyChatDisplay :1043, and the switch* functions at :471-551

export interface StTheme {
    name?: string;
    main_text_color?: string;
    italics_text_color?: string;
    underline_text_color?: string;
    quote_text_color?: string;
    blur_tint_color?: string;
    chat_tint_color?: string;
    user_mes_blur_tint_color?: string;
    bot_mes_blur_tint_color?: string;
    shadow_color?: string;
    border_color?: string;
    fastui_bg_color?: string;
    blur_strength?: number;
    shadow_width?: number;
    font_scale?: number;
    chat_width?: number;
    fast_ui_mode?: boolean;
    waifuMode?: boolean;
    noShadows?: boolean;
    avatar_style?: number;
    chat_display?: number;
    timer_enabled?: boolean;
    timestamps_enabled?: boolean;
    timestamp_model_icon?: boolean;
    mesIDDisplay_enabled?: boolean;
    hideChatAvatars_enabled?: boolean;
    message_token_count_enabled?: boolean;
    expand_message_actions?: boolean;
    reduced_motion?: boolean;
    custom_css?: string;
    [key: string]: unknown;
}

/**
 * SillyTavern's default theme. A new user starts with `"theme": "Dark Lite"`
 * (default/content/settings.json:128). Values from default/content/themes/Dark Lite.json.
 */
export const DARK_LITE: StTheme = {
    name: 'Dark Lite',
    blur_strength: 10,
    main_text_color: 'rgba(220, 220, 210, 1)',
    italics_text_color: 'rgba(145, 145, 145, 1)',
    underline_text_color: 'rgba(188, 231, 207, 1)',
    quote_text_color: 'rgba(225, 138, 36, 1)',
    blur_tint_color: 'rgba(23, 23, 23, 1)',
    chat_tint_color: 'rgba(23, 23, 23, 1)',
    user_mes_blur_tint_color: 'rgba(30, 30, 30, 0.9)',
    bot_mes_blur_tint_color: 'rgba(30, 30, 30, 0.9)',
    shadow_color: 'rgba(0, 0, 0, 1)',
    shadow_width: 2,
    border_color: 'rgba(0, 0, 0, 1)',
    font_scale: 1,
    fast_ui_mode: true,
    waifuMode: false,
    avatar_style: 0,
    chat_display: 0,
    noShadows: true,
    chat_width: 50,
    timer_enabled: false,
    timestamps_enabled: true,
    timestamp_model_icon: true,
    mesIDDisplay_enabled: false,
    hideChatAvatars_enabled: false,
    message_token_count_enabled: false,
    expand_message_actions: false,
    custom_css: '',
    reduced_motion: false,
};

const COLOR_VARIABLES: [keyof StTheme, string][] = [
    ['main_text_color', '--SmartThemeBodyColor'],
    ['italics_text_color', '--SmartThemeEmColor'],
    ['underline_text_color', '--SmartThemeUnderlineColor'],
    ['quote_text_color', '--SmartThemeQuoteColor'],
    ['fastui_bg_color', '--SmartThemeFastUIBGColor'],
    ['blur_tint_color', '--SmartThemeBlurTintColor'],
    ['chat_tint_color', '--SmartThemeChatTintColor'],
    ['user_mes_blur_tint_color', '--SmartThemeUserMesBlurTintColor'],
    ['bot_mes_blur_tint_color', '--SmartThemeBotMesBlurTintColor'],
    ['shadow_color', '--SmartThemeShadowColor'],
    ['border_color', '--SmartThemeBorderColor'],
];

export interface AppliedTheme {
    /** Properties SillyTavern sets on document.documentElement.style. */
    rootStyle: Record<string, string>;
    bodyClasses: string[];
    customCss: string;
    /** Chat width in percent of the window, `chat_width`. */
    chatWidth: number;
}

/** Turns a theme into the variables, classes, and CSS that SillyTavern applies. */
export function applyTheme(theme: StTheme): AppliedTheme {
    const rootStyle: Record<string, string> = {};
    for (const [key, variable] of COLOR_VARIABLES) {
        const value = theme[key];
        if (typeof value === 'string' && value) rootStyle[variable] = value;
    }
    // applyThemeColor('main'), power-user.js:1108
    if (typeof theme.main_text_color === 'string' && theme.main_text_color.includes('(')) {
        const color = theme.main_text_color.split('(')[1]!.split(')')[0]!.split(',');
        ['R', 'G', 'B', 'A'].forEach((channel, i) => {
            if (color[i] !== undefined) rootStyle[`--SmartThemeCheckboxBgColor${channel}`] = color[i]!;
        });
    }
    if (typeof theme.blur_strength === 'number') rootStyle['--blurStrength'] = String(theme.blur_strength);
    if (typeof theme.shadow_width === 'number') rootStyle['--shadowWidth'] = String(theme.shadow_width);
    if (typeof theme.font_scale === 'number') rootStyle['--fontScale'] = String(theme.font_scale);
    const chatWidth = typeof theme.chat_width === 'number' && theme.chat_width > 0 ? theme.chat_width : 50;
    rootStyle['--sheldWidth'] = `${chatWidth}vw`;

    const classes: [string, boolean][] = [
        ['no-blur', !!theme.fast_ui_mode],
        ['waifuMode', !!theme.waifuMode],
        ['noShadows', !!theme.noShadows],
        ['big-avatars', theme.avatar_style === 1],
        ['square-avatars', theme.avatar_style === 2],
        ['rounded-avatars', theme.avatar_style === 3],
        ['bubblechat', theme.chat_display === 1],
        ['documentstyle', theme.chat_display === 2],
        ['no-timer', theme.timer_enabled === false],
        ['no-timestamps', theme.timestamps_enabled === false],
        ['no-modelIcons', theme.timestamp_model_icon === false],
        ['no-mesIDDisplay', theme.mesIDDisplay_enabled === false],
        ['hideChatAvatars', !!theme.hideChatAvatars_enabled],
        ['no-tokenCount', theme.message_token_count_enabled === false],
        ['expandMessageActions', !!theme.expand_message_actions],
        ['reduced-motion', !!theme.reduced_motion],
    ];
    return {
        rootStyle,
        bodyClasses: classes.filter(([, on]) => on).map(([name]) => name),
        customCss: typeof theme.custom_css === 'string' ? theme.custom_css : '',
        chatWidth,
    };
}

/** Reads a SillyTavern theme file. Throws when the file isn't a theme. */
export function parseThemeFile(text: string): StTheme {
    const data = JSON.parse(text) as unknown;
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('This file is not a SillyTavern theme.');
    const theme = data as StTheme;
    const known = ['main_text_color', 'quote_text_color', 'blur_tint_color', 'chat_display', 'custom_css'];
    if (!known.some((key) => key in theme)) throw new Error('This file is not a SillyTavern theme.');
    return theme;
}
