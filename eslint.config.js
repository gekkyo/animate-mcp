import jsdoc from "eslint-plugin-jsdoc";
import tsParser from "@typescript-eslint/parser";
import stylistic from "@stylistic/eslint-plugin";

const namedFunctionContexts = [
  "FunctionDeclaration[id.name]",
  "VariableDeclarator > ArrowFunctionExpression",
  "VariableDeclarator > FunctionExpression",
  "MethodDefinition",
];

// Any scope* map (scopeEase, scopeKeyframes, ...) must go through scopeMapKey, so a new map cannot slip past the check.
const scopeMapIndexRule = {
  selector:
    "MemberExpression[computed=true][object.name=/^(scope[A-Z]\\w*|groupSlots)$/]:not([property.name='mapKey']):not([property.callee.name='scopeMapKey'])",
  message:
    "Index the scope maps only with scopeMapKey(scope) (or the prefixed local `mapKey`); a Library name can collide with Object.prototype.",
};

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
      // Scope maps are plain objects: a Library name like "constructor" must not be a bare key.
      "no-restricted-syntax": [
        "error",
        scopeMapIndexRule,
      ],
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
  // Library JSFL takes the document as a parameter; only the entry script reads the active document.
  {
    files: ["server/jsfl/lottie/*.jsfl"],
    ignores: ["server/jsfl/lottie/export-lottie.jsfl"],
    rules: {
      "no-restricted-syntax": [
        "error",
        scopeMapIndexRule,
        {
          selector: "CallExpression[callee.object.name='fl'][callee.property.name='getDocumentDOM']",
          message: "Library JSFL takes the document as a parameter; only export-lottie.jsfl reads fl.getDocumentDOM().",
        },
      ],
    },
  },
  // Biome does not parse .jsfl, so indent is the only formatting check these files get.
  {
    files: ["server/jsfl/**/*.jsfl"],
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
        {
          selector:
            "TSAsExpression[expression.type='TSAsExpression'][expression.typeAnnotation.type='TSUnknownKeyword']",
          message: "Do not chain `as unknown as`; use a properly typed adapter or explain a genuine type boundary.",
        },
      ],
    },
  },
];
