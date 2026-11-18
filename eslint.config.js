import jsdoc from "eslint-plugin-jsdoc";
import tsParser from "@typescript-eslint/parser";
import stylistic from "@stylistic/eslint-plugin";

const namedFunctionContexts = [
  "FunctionDeclaration[id.name]",
  "VariableDeclarator > ArrowFunctionExpression",
  "VariableDeclarator > FunctionExpression",
  "MethodDefinition",
];

const jsdocRules = {
  "jsdoc/require-description": ["error", { contexts: namedFunctionContexts }],
  "jsdoc/require-jsdoc": [
    "error",
    {
      require: {
        ArrowFunctionExpression: false,
        FunctionDeclaration: false,
        FunctionExpression: false,
        MethodDefinition: false,
      },
      contexts: namedFunctionContexts,
    },
  ],
  "jsdoc/require-param": ["error", { contexts: namedFunctionContexts }],
  "jsdoc/require-param-description": ["error", { contexts: namedFunctionContexts }],
  "jsdoc/require-returns": ["error", { contexts: namedFunctionContexts }],
};

export default [
  {
    files: ["server/**/*.ts", "server/**/*.mjs"],
    plugins: { jsdoc },
    rules: jsdocRules,
  },
  {
    files: ["server/**/*.mjs"],
    languageOptions: {
      globals: {
        Buffer: "readonly",
        clearTimeout: "readonly",
        console: "readonly",
        process: "readonly",
        setInterval: "readonly",
        setTimeout: "readonly",
        URL: "readonly",
      },
    },
    rules: { "no-undef": "error" },
  },
  {
    files: ["server/jsfl/**/*.jsfl"],
    languageOptions: {
      ecmaVersion: 5,
      sourceType: "script",
      parserOptions: { ecmaFeatures: { globalReturn: true } },
    },
    plugins: { jsdoc },
    rules: {
      ...jsdocRules,
      "no-restricted-globals": ["error", { name: "JSON", message: "JSFL does not provide the JSON global." }],
      // ES3 runtime: ES5 library methods parse fine but are missing when Animate runs the script.
      "no-restricted-properties": [
        "error",
        ...["keys", "create", "defineProperty"].map((property) => ({ object: "Object", property })),
        { object: "Array", property: "isArray" },
        ...["forEach", "map", "filter", "reduce", "reduceRight", "some", "every", "trim", "bind"].map((property) => ({
          property,
          message: "Not available in Animate's ES3 JSFL runtime.",
        })),
      ],
    },
  },
  // Biome does not parse .jsfl, so indent is the only formatting check these files get.
  // shortcut: files below predate the rule with mixed indents; reformat one and drop it from `ignores`.
  {
    files: ["server/jsfl/**/*.jsfl"],
    ignores: [
      "server/jsfl/timeline/export-lottie.jsfl",
      ...[
        "library/helpers", "library/index", "library/ops", "document/audit-document", "timeline/convert-to-symbol",
        "timeline/distribute", "timeline/edit-elements", "timeline/edit-text", "timeline/frames", "timeline/helpers",
        "timeline/index", "timeline/inspect-timeline", "timeline/layers", "timeline/tween",
      ].map((name) => `server/jsfl/${name}.jsfl`),
    ],
    plugins: { "@stylistic": stylistic },
    rules: { "@stylistic/indent": ["error", 2] },
  },
  {
    files: ["server/jsfl/timeline/export-lottie.jsfl"],
    plugins: { "@stylistic": stylistic },
    rules: { "@stylistic/indent": ["error", 4] },
  },
  {
    languageOptions: { parser: tsParser },
    files: ["server/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "TSAsExpression[typeAnnotation.type='TSNeverKeyword']",
          message: "Do not use `as never` to bypass type checking; use a properly typed adapter.",
        },
      ],
    },
  },
];
