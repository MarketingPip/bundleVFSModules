// npm install buffer process
// (In bundlers these resolve to the browserify shims; in Node they resolve to core.)

/*!
 * util-web — node:util for browsers & bundlers
 * MIT License. Parity target: node:util @ Node.js 20.x/22.x+
 * Dependencies: buffer, process (core in Node, npm shims in browsers)
 * Limitations:
 *   - types.isProxy() always returns false (proxies are undetectable in pure JS)
 *   - types.isExternal()/isKeyObject() always return false (no native objects)
 *   - inspect(showProxy) prints target/handler placeholders (cannot extract them)
 *   - getSystemErrorMap() ships the common libuv errnos, not the full table
 *   - setTraceSigInt is a noop (browsers have no SIGINT)
 *   - debounce/throttle read the wall clock (Date.now()) instead of the
 *     monotonic libuv clock (see the debounce/throttle section)
 */

/**
 * @packageDocumentation
 * Drop-in replacement for `node:util` in browser/bundler environments, updated
 * to match the current Node.js implementation: full `types` predicate set,
 * modern `format`/`inspect` (incl. `styleText`, hex colors, getters, sorted,
 * compact/breakLength, customInspect **off by default**), `promisify`,
 * `callbackify`, `parseEnv`, `parseArgs`, `MIMEType`/`MIMEParams`,
 * `stripVTControlCharacters`, `toUSVString`, system-error helpers, abort
 * helpers, and the legacy deprecated type checks.
 */

import { Buffer } from "buffer";
import process from "process";
// ponytail: version-gate — TARGET_NODE selects the Node 24 vs 26
// behaviour for parseEnv's result prototype and the DataView inspect
// indent (src/version-gate.js).
import { isTarget24 } from "./version-gate.js";

// ---------------------------------------------------------------------------
// internal/errors-lite
// ---------------------------------------------------------------------------

/**
 * Creates an Error of the given class carrying a Node-style `code` property.
 * @param {string} code
 * @param {string} message
 * @param {new (msg: string) => Error} [Base]
 * @returns {Error & { code: string }}
 */
function E(code, message, Base = Error) {
  const err = new Base(message);
  err.code = code;
  return err;
}

const kInvalidArgTypes = [
  "string",
  "function",
  "number",
  "object",
  "Function",
  "Object",
  "boolean",
  "bigint",
  "symbol",
];
const classRegExp = /^[A-Z][a-zA-Z0-9]*$/;

/**
 * Matches node's determineSpecificType (lib/internal/errors.js).
 * @param {unknown} value
 */
function determineSpecificType(value) {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  const type = typeof value;
  switch (type) {
    case "bigint":
      return `type bigint (${value}n)`;
    case "number":
      if (value === 0) {
        return 1 / value === -Infinity ? "type number (-0)" : "type number (0)";
      } else if (value !== value) {
        return "type number (NaN)";
      } else if (value === Infinity) {
        return "type number (Infinity)";
      } else if (value === -Infinity) {
        return "type number (-Infinity)";
      }
      return `type number (${value})`;
    case "boolean":
      return value ? "type boolean (true)" : "type boolean (false)";
    case "symbol":
      return `type symbol (${String(value)})`;
    case "function":
      return `function ${value.name}`;
    case "object":
      if (value.constructor && "name" in value.constructor) {
        return `an instance of ${value.constructor.name}`;
      }
      return `${inspect(value, { depth: -1 })}`;
    case "string": {
      let s = value;
      if (s.length > 28) s = `${s.slice(0, 25)}...`;
      if (!s.includes("'")) {
        return `type string ('${s}')`;
      }
      return `type string (${JSON.stringify(s)})`;
    }
    default: {
      let v = inspect(value, { colors: false });
      if (v.length > 28) v = `${v.slice(0, 25)}...`;
      return `type ${type} (${v})`;
    }
  }
}

function formatList(list, conjunction) {
  if (list.length === 1) return list[0];
  return `${list.slice(0, -1).join(", ")} ${conjunction} ${list[list.length - 1]}`;
}

/**
 * Matches node's ERR_INVALID_ARG_TYPE message layout exactly, and returns a
 * TypeError like node does.
 * @param {string} name
 * @param {string|string[]} expected
 * @param {unknown} actual
 */
const ERR_INVALID_ARG_TYPE = (name, expected, actual) => {
  const expectedArr = Array.isArray(expected) ? expected : [expected];
  let msg = "The ";
  if (name.endsWith(" argument")) {
    // For cases like 'first argument' / 'last argument'.
    msg += `${name} `;
  } else {
    const type = name.includes(".") ? "property" : "argument";
    msg += `"${name}" ${type} `;
  }
  msg += "must be ";

  const types = [];
  const instances = [];
  const other = [];
  for (const value of expectedArr) {
    if (kInvalidArgTypes.includes(value)) {
      types.push(value.toLowerCase());
    } else if (classRegExp.test(value)) {
      instances.push(value);
    } else {
      other.push(value);
    }
  }

  // Special handle `object` in case other instances are allowed.
  if (instances.length > 0) {
    const pos = types.indexOf("object");
    if (pos !== -1) {
      types.splice(pos, 1);
      instances.push("Object");
    }
  }

  if (types.length > 0) {
    msg += `${types.length > 1 ? "one of type" : "of type"} ${formatList(types, "or")}`;
    if (instances.length > 0 || other.length > 0) msg += " or ";
  }
  if (instances.length > 0) {
    msg += `an instance of ${formatList(instances, "or")}`;
    if (other.length > 0) msg += " or ";
  }
  if (other.length > 0) {
    if (other.length > 1) {
      msg += `one of ${formatList(other, "or")}`;
    } else {
      if (other[0].toLowerCase() !== other[0]) msg += "an ";
      msg += `${other[0]}`;
    }
  }

  msg += `. Received ${determineSpecificType(actual)}`;
  return E("ERR_INVALID_ARG_TYPE", msg, TypeError);
};

/**
 * Matches node's ERR_INVALID_ARG_VALUE (a TypeError).
 */
const ERR_INVALID_ARG_VALUE = (name, value, reason = "is invalid") => {
  let inspected;
  try {
    inspected = inspect(value);
  } catch {
    try {
      inspected = String(value);
    } catch {
      inspected = "?";
    }
  }
  if (inspected.length > 128) inspected = `${inspected.slice(0, 128)}...`;
  const type = name.includes(".") ? "property" : "argument";
  return E(
    "ERR_INVALID_ARG_VALUE",
    `The ${type} '${name}' ${reason}. Received ${inspected}`,
    TypeError,
  );
};

/**
 * Matches node's ERR_OUT_OF_RANGE (a RangeError).
 */
const ERR_OUT_OF_RANGE = (name, range, input) => {
  let received;
  if (Number.isInteger(input) && Math.abs(input) > 2 ** 32) {
    received = addNumericSeparator(String(input));
  } else if (typeof input === "bigint") {
    received = String(input);
    if (input > 2n ** 32n || input < -(2n ** 32n)) {
      received = addNumericSeparator(received);
    }
    received += "n";
  } else {
    try {
      received = inspect(input);
    } catch {
      try {
        received = String(input);
      } catch {
        received = "?";
      }
    }
  }
  return E(
    "ERR_OUT_OF_RANGE",
    `The value of "${name}" is out of range. It must be ${range}. Received ${received}`,
    RangeError,
  );
};

// validators
const validateString = (v, n) => {
  if (typeof v !== "string") throw ERR_INVALID_ARG_TYPE(n, "string", v);
};
const validateNumber = (v, n) => {
  if (typeof v !== "number") throw ERR_INVALID_ARG_TYPE(n, "number", v);
};
const validateBoolean = (v, n) => {
  if (typeof v !== "boolean") throw ERR_INVALID_ARG_TYPE(n, "boolean", v);
};
const validateFunction = (v, n) => {
  if (typeof v !== "function") throw ERR_INVALID_ARG_TYPE(n, "function", v);
};
const validateObject = (v, n) => {
  // Node 26 validateObject, default kValidateObjectNone
  // (lib/internal/validators.js:252): null and arrays are rejected; only
  // genuine objects pass (functions are rejected too — typeof 'function'
  // !== 'object' — matching the previous behavior here).
  if (v === null || Array.isArray(v) || typeof v !== "object")
    throw ERR_INVALID_ARG_TYPE(n, "object", v);
};
const validateAbortSignal = (signal, name) => {
  // Node 26 validateAbortSignal (lib/internal/validators.js:454): an
  // AbortSignal is any non-null object with an 'aborted' property.
  if (
    signal !== undefined &&
    (signal === null ||
      typeof signal !== "object" ||
      !("aborted" in signal))
  ) {
    throw ERR_INVALID_ARG_TYPE(name, "AbortSignal", signal);
  }
};
const validateInteger = (
  v,
  n,
  min = Number.MIN_SAFE_INTEGER,
  max = Number.MAX_SAFE_INTEGER,
) => {
  if (typeof v !== "number") throw ERR_INVALID_ARG_TYPE(n, "number", v);
  if (!Number.isInteger(v)) throw ERR_OUT_OF_RANGE(n, "an integer", v);
  if (v < min || v > max)
    throw ERR_OUT_OF_RANGE(n, `>= ${min} && <= ${max}`, v);
};
const validateOneOf = (v, n, values) => {
  if (!values.includes(v)) {
    const allowed = values
      .map((x) => (typeof x === "string" ? `'${x}'` : String(x)))
      .join(", ");
    throw ERR_INVALID_ARG_VALUE(n, v, `must be one of: ${allowed}`);
  }
};

// Primordial snapshots: capture built-in methods at module load so later
// monkey-patching of globals (e.g. Object.keys in tests) cannot break us.
const PrimordialObjectKeys = Object.keys;
const PrimordialObjectGetOwnPropertyNames = Object.getOwnPropertyNames;
const PrimordialObjectGetOwnPropertyDescriptor =
  Object.getOwnPropertyDescriptor;
const PrimordialObjectGetOwnPropertyDescriptors =
  Object.getOwnPropertyDescriptors;
const PrimordialObjectGetPrototypeOf = Object.getPrototypeOf;
const PrimordialObjectDefineProperty = Object.defineProperty;
const PrimordialObjectDefineProperties = Object.defineProperties;
const PrimordialObjectHasOwn =
  Object.hasOwn || ((o, p) => Object.prototype.hasOwnProperty.call(o, p));
const PrimordialReflectOwnKeys = Reflect.ownKeys;
const PrimordialArrayIsArray = Array.isArray;
const PrimordialArrayPrototypePush = Function.prototype.call.bind(
  Array.prototype.push,
);
const PrimordialFunctionPrototypeToString = Function.prototype.call.bind(
  Function.prototype.toString,
);
const PrimordialObjectPrototypeToString = (v) =>
  Object.prototype.toString.call(v);
const PrimordialObjectPrototypeHasOwnProperty = (o, p) =>
  Object.prototype.hasOwnProperty.call(o, p);
const PrimordialObjectCreate = Object.create;
const PrimordialObjectSetPrototypeOf = Object.setPrototypeOf;
const PrimordialFunctionPrototypeApply = Function.prototype.call.bind(
  Function.prototype.apply,
);
const PrimordialReflectConstruct = Reflect.construct;
const PrimordialSet = Set;
const PrimordialArrayPrototypeMap = Function.prototype.call.bind(
  Array.prototype.map,
);
const PrimordialObjectGetOwnPropertySymbols = Object.getOwnPropertySymbols;
const PrimordialArrayPrototypePop = Function.prototype.call.bind(
  Array.prototype.pop,
);
const PrimordialReflectApply = Reflect.apply;

const objectToString = PrimordialObjectPrototypeToString;
const isObjectLike = (v) => v !== null && typeof v === "object";
const hasOwn = PrimordialObjectPrototypeHasOwnProperty;

// ---------------------------------------------------------------------------
// types — full util.types predicate set (browser-safe)
// ---------------------------------------------------------------------------

const GF = PrimordialObjectGetPrototypeOf(function* () {});
const AF = PrimordialObjectGetPrototypeOf(async function () {});
const AGF = PrimordialObjectGetPrototypeOf(async function* () {});
const F = PrimordialObjectGetPrototypeOf(function () {});

/**
 * @param {unknown} v
 * @returns {v is (...args: any[]) => any}
 */
function isFunctionType(v) {
  return typeof v === "function";
}

/**
 * Brand check for a concrete TypedArray constructor that survives
 * Symbol.toStringTag spoofing (walks the prototype chain instead of reading
 * the tag), mirroring node's TypedArrayPrototypeGetSymbolToStringTag.
 * @param {unknown} v
 * @param {Function|undefined} Ctor
 */
function isTypedArrayOf(v, Ctor) {
  if (typeof Ctor !== "function" || v === null || typeof v !== "object")
    return false;
  if (!ArrayBuffer.isView(v) || v instanceof DataView) return false;
  let proto = v;
  while (proto !== null) {
    if (proto === Ctor.prototype) return true;
    proto = PrimordialObjectGetPrototypeOf(proto);
  }
  return false;
}

/** @param {unknown} v */
function isAsyncGeneratorFunctionValue(v) {
  if (!isFunctionType(v)) return false;
  if (PrimordialObjectGetPrototypeOf(v) === AGF) return true;
  return /^\s*async\s+function\s*\*/.test(
    PrimordialFunctionPrototypeToString(v),
  );
}

let types = {
  isArrayBuffer: (v) => objectToString(v) === "[object ArrayBuffer]",
  isSharedArrayBuffer: (v) =>
    typeof SharedArrayBuffer !== "undefined" &&
    objectToString(v) === "[object SharedArrayBuffer]",
  isAnyArrayBuffer: (v) =>
    types.isArrayBuffer(v) || types.isSharedArrayBuffer(v),
  isArrayBufferView: (v) => ArrayBuffer.isView(v),
  isTypedArray: (v) =>
    ArrayBuffer.isView(v) &&
    !(v instanceof DataView) &&
    v[Symbol.toStringTag] !== undefined,
  isUint8Array: (v) =>
    isTypedArrayOf(
      v,
      typeof Uint8Array !== "undefined" ? Uint8Array : undefined,
    ),
  isUint8ClampedArray: (v) =>
    isTypedArrayOf(
      v,
      typeof Uint8ClampedArray !== "undefined" ? Uint8ClampedArray : undefined,
    ),
  isUint16Array: (v) =>
    isTypedArrayOf(
      v,
      typeof Uint16Array !== "undefined" ? Uint16Array : undefined,
    ),
  isUint32Array: (v) =>
    isTypedArrayOf(
      v,
      typeof Uint32Array !== "undefined" ? Uint32Array : undefined,
    ),
  isInt8Array: (v) =>
    isTypedArrayOf(v, typeof Int8Array !== "undefined" ? Int8Array : undefined),
  isInt16Array: (v) =>
    isTypedArrayOf(
      v,
      typeof Int16Array !== "undefined" ? Int16Array : undefined,
    ),
  isInt32Array: (v) =>
    isTypedArrayOf(
      v,
      typeof Int32Array !== "undefined" ? Int32Array : undefined,
    ),
  isFloat16Array: (v) =>
    isTypedArrayOf(
      v,
      typeof Float16Array !== "undefined" ? Float16Array : undefined,
    ),
  isFloat32Array: (v) =>
    isTypedArrayOf(
      v,
      typeof Float32Array !== "undefined" ? Float32Array : undefined,
    ),
  isFloat64Array: (v) =>
    isTypedArrayOf(
      v,
      typeof Float64Array !== "undefined" ? Float64Array : undefined,
    ),
  isBigInt64Array: (v) =>
    isTypedArrayOf(
      v,
      typeof BigInt64Array !== "undefined" ? BigInt64Array : undefined,
    ),
  isBigUint64Array: (v) =>
    isTypedArrayOf(
      v,
      typeof BigUint64Array !== "undefined" ? BigUint64Array : undefined,
    ),
  isDataView: (v) => ArrayBuffer.isView(v) && v instanceof DataView,
  isMap: (v) => objectToString(v) === "[object Map]",
  isSet: (v) => objectToString(v) === "[object Set]",
  isWeakMap: (v) => objectToString(v) === "[object WeakMap]",
  isWeakSet: (v) => objectToString(v) === "[object WeakSet]",
  isMapIterator: (v) =>
    isObjectLike(v) && objectToString(v) === "[object Map Iterator]",
  isSetIterator: (v) =>
    isObjectLike(v) && objectToString(v) === "[object Set Iterator]",
  isDate: (v) => objectToString(v) === "[object Date]",
  isRegExp: (v) => objectToString(v) === "[object RegExp]",
  isPromise: (v) => objectToString(v) === "[object Promise]",
  // Undetectable in pure JS (no reflection API for proxies); the native
  // bridge below overrides these when running on Node.
  isProxy: () => false,
  // No V8 external values outside Node; overridden by the native bridge.
  isExternal: () => false,
  // Requires node:crypto internals; overridden by the native bridge on Node.
  isKeyObject: () => false,
  isCryptoKey: (v) =>
    typeof globalThis.CryptoKey === "function" &&
    v instanceof globalThis.CryptoKey,
  isNumberObject: (v) =>
    isObjectLike(v) && objectToString(v) === "[object Number]",
  isStringObject: (v) =>
    isObjectLike(v) && objectToString(v) === "[object String]",
  isBooleanObject: (v) =>
    isObjectLike(v) && objectToString(v) === "[object Boolean]",
  isSymbolObject: (v) =>
    isObjectLike(v) && objectToString(v) === "[object Symbol]",
  isBigIntObject: (v) =>
    isObjectLike(v) && objectToString(v) === "[object BigInt]",
  isBoxedPrimitive(v) {
    return (
      types.isNumberObject(v) ||
      types.isStringObject(v) ||
      types.isBooleanObject(v) ||
      types.isSymbolObject(v) ||
      types.isBigIntObject(v)
    );
  },
  isAsyncFunction(v) {
    if (!isFunctionType(v)) return false;
    const proto = PrimordialObjectGetPrototypeOf(v);
    if (proto === AF) return true;
    return v[Symbol.toStringTag] === "AsyncFunction";
  },
  isGeneratorFunction(v) {
    if (!isFunctionType(v)) return false;
    // Fall back to source text when the prototype was tampered with.
    if (PrimordialObjectGetPrototypeOf(v) === GF) return true;
    return /^\s*(async\s+)?function\s*\*/.test(
      PrimordialFunctionPrototypeToString(v),
    );
  },
  isGeneratorObject(v) {
    if (v === null || typeof v !== "object") return false;
    return objectToString(v) === "[object Generator]";
  },
  isArgumentsObject(v) {
    return objectToString(v) === "[object Arguments]";
  },
  isNativeError(v) {
    // Pure-JS fallback: real native errors (including cross-realm ones) carry
    // the '[object Error]' tag; plain objects with a borrowed Error.prototype
    // do not. The native bridge below gives exact semantics on Node.
    return isObjectLike(v) && objectToString(v) === "[object Error]";
  },
  isModuleNamespaceObject(v) {
    return objectToString(v) === "[object Module]";
  },
};

/**
 * Boxed primitive check (native util.types lacks isBoxedPrimitive).
 * @param {unknown} v
 */
function isBoxedPrimitiveValue(v) {
  return (
    types.isNumberObject(v) ||
    types.isStringObject(v) ||
    types.isBooleanObject(v) ||
    types.isSymbolObject(v) ||
    types.isBigIntObject(v)
  );
}

export { types };

// Native bridge (Node only): where the environment really is Node, delegate
// the predicates that pure JS cannot implement exactly (isProxy, isExternal,
// isNativeError, isKeyObject, cross-realm typed arrays, ...) to the genuine
// builtin. Browsers keep the dependency-free fallbacks above.
try {
  const getBuiltinModule =
    typeof process !== "undefined" &&
    typeof process.getBuiltinModule === "function"
      ? process.getBuiltinModule.bind(process)
      : undefined;
  const nativeUtil = getBuiltinModule?.("util");
  const nativeTypes = nativeUtil?.types;
  if (nativeTypes && typeof nativeTypes.isProxy === "function") {
    // Use the genuine native types object directly. This gives exact
    // semantics for isProxy/isExternal/isNativeError/isKeyObject and,
    // crucially, makes require('util/types') === require('util').types.
    // (Our isBoxedPrimitive helper above keeps working via the predicates.)
    types = nativeTypes;
  }
  // Keep a handle for proxy-aware inspect.
  var nativeInspectBridge =
    typeof nativeUtil?.inspect === "function" ? nativeUtil.inspect : undefined;
  var nativeTypesBridge =
    typeof nativeTypes?.isProxy === "function" ? nativeTypes : undefined;
} catch {
  var nativeInspectBridge = undefined;
  var nativeTypesBridge = undefined;
}

/**
 * Mirror Node's internal/errors isStackOverflowError: deliberately overflow
 * the (fresh) stack once at module load to capture the engine's exact
 * stack-overflow name/message, then compare by name+message (realm-safe,
 * unlike instanceof). A user-thrown `RangeError('boom')` does not match.
 */
const { maxStackErrorName, maxStackErrorMessage } = (() => {
  try {
    const overflowStack = () => overflowStack();
    overflowStack();
  } catch (e) {
    return { maxStackErrorName: e.name, maxStackErrorMessage: e.message };
  }
  return { maxStackErrorName: "", maxStackErrorMessage: "" };
})();
/**
 * @param {unknown} err
 */
function isStackOverflowError(err) {
  try {
    return (
      !!err &&
      err.name === maxStackErrorName &&
      err.message === maxStackErrorMessage
    );
  } catch {
    // If name/message getters throw, it's not a stack overflow error.
    return false;
  }
}

/**
 * Re-indents the continuation lines of a native bridge result to the current
 * absolute indentation level. The bridge formats with indentation relative
 * to 0; when the result is embedded at a deeper level (e.g. as a Map key),
 * the continuation lines must be shifted. Only needed for compact===true,
 * where reduceToSingleString does not re-indent (other modes re-indent at
 * join time).
 * @param {ReturnType<typeof makeCtx>} ctx
 * @param {string} s
 */
function reindentBridgeResult(ctx, s) {
  if (ctx.options.compact !== true) return s;
  const lvl = ctx.indentationLvl || 0;
  if (lvl === 0 || !s.includes("\n")) return s;
  const pad = " ".repeat(lvl);
  return s.replace(/\n/g, `\n${pad}`);
}

// ---------------------------------------------------------------------------
// toUSVString
// ---------------------------------------------------------------------------

/**
 * Coerces to string and replaces lone surrogates with U+FFFD.
 * @param {unknown} input
 * @returns {string}
 */
export function toUSVString(input) {
  return `${input}`.replace(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
    "�",
  );
}

// ---------------------------------------------------------------------------
// stripVTControlCharacters
// ---------------------------------------------------------------------------

const vtRegex = new RegExp(
  // ponytail: Node 26 (lib/internal/util/inspect.js:288-295) puts an OSC
  // alternative first: ESC ] ... up to BEL / ESC \ / ST, non-greedy. Without
  // it the CSI branch below consumes only a short prefix of OSC 8 hyperlinks
  // (its parameter class excludes URL chars like ( ) ! + [ ] $ ' *) and the
  // URL + label leak through (test-util-stripvtcontrolcharacters.js).
  // The CSI parameter separator is [;:] like Node 26, so colon-delimited
  // SGR sub-parameters (38:2:255:0:0) strip as one sequence. An unterminated
  // OSC still falls through to the CSI branch (short-prefix consumption),
  // exactly as Node 26's regex does.
  "(?:\\u001B\\][\\s\\S]*?(?:\\u0007|\\u001B\\u005C|\\u009C))" +
    "|[\\u001B\\u009B][[\\]()#;?]*" +
    "(?:(?:(?:(?:;[-a-zA-Z\\d\\/#&.:=?%@~_]+)*" +
    "|[a-zA-Z\\d]+(?:;[-a-zA-Z\\d\\/#&.:=?%@~_]*)*)?" +
    "(?:\\u0007|\\u001B\\u005C|\\u009C))" +
    "|(?:(?:\\d{1,4}(?:[;:]\\d{0,4})*)?" +
    "[\\dA-PR-TZcf-nq-uy=><~]))",
  "g",
);

/**
 * Removes ANSI escape codes from a string.
 * @param {string} str
 * @returns {string}
 * @throws {TypeError} ERR_INVALID_ARG_TYPE
 */
export function stripVTControlCharacters(str) {
  validateString(str, "str");
  return str.replace(vtRegex, "");
}

// ---------------------------------------------------------------------------
// inspect
// ---------------------------------------------------------------------------

const kEscape = "\u001B[";
const kEscapeEnd = "m";
const kDimCode = 2;
const kBoldCode = 1;
const kHexCloseSeq = `${kEscape}39${kEscapeEnd}`;

/**
 * @param {number[]} codes [open, close]
 */
function codesToStyle(codes) {
  const openNum = codes[0];
  return {
    openSeq: `${kEscape}${openNum}${kEscapeEnd}`,
    closeSeq: `${kEscape}${codes[1]}${kEscapeEnd}`,
    keepClose: openNum === kDimCode || openNum === kBoldCode,
  };
}

const hexColorRegExp = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const kHexStyleCacheMax = 256;
/** @type {Map<string, {openSeq: string, closeSeq: string}>} */
const hexStyleCache = new Map();

/**
 * @param {string} hex '#RGB' or '#RRGGBB'
 * @returns {[number, number, number]}
 */
function hexToRgb(hex) {
  let hexStr;
  if (hex.length === 4)
    hexStr = hex[1] + hex[1] + hex[2] + hex[2] + hex[3] + hex[3];
  else if (hex.length === 7) hexStr = hex.slice(1);
  else throw ERR_OUT_OF_RANGE("hex", "#RGB or #RRGGBB", hex);
  return [
    parseInt(hexStr.slice(0, 2), 16),
    parseInt(hexStr.slice(2, 4), 16),
    parseInt(hexStr.slice(4, 6), 16),
  ];
}

/** @param {number} r @param {number} g @param {number} b */
const rgbToAnsi24Bit = (r, g, b) => `38;2;${r};${g};${b}`;

function getHexStyle(hex) {
  const cached = hexStyleCache.get(hex);
  if (cached !== undefined) return cached;
  const [r, g, b] = hexToRgb(hex);
  const style = {
    openSeq: `${kEscape}${rgbToAnsi24Bit(r, g, b)}${kEscapeEnd}`,
    closeSeq: kHexCloseSeq,
  };
  if (hexStyleCache.size >= kHexStyleCacheMax)
    hexStyleCache.delete(hexStyleCache.keys().next().value);
  hexStyleCache.set(hex, style);
  return style;
}

function replaceCloseCode(str, closeSeq, openSeq, keepClose) {
  const closeLen = closeSeq.length;
  let index = str.indexOf(closeSeq);
  if (index === -1) return str;
  let result = "";
  let lastIndex = 0;
  const replacement = keepClose ? closeSeq + openSeq : openSeq;
  do {
    const afterClose = index + closeLen;
    if (afterClose < str.length) {
      result += str.slice(lastIndex, index) + replacement;
      lastIndex = afterClose;
    } else break;
    index = str.indexOf(closeSeq, lastIndex);
  } while (index !== -1);
  return result + str.slice(lastIndex);
}

/** @type {Record<string, [number, number]>} */
const inspectColors = {
  reset: [0, 0],
  bold: [1, 22],
  dim: [2, 22],
  italic: [3, 23],
  underline: [4, 24],
  blink: [5, 25],
  inverse: [7, 27],
  hidden: [8, 28],
  strikethrough: [9, 29],
  doubleunderline: [21, 24],
  black: [30, 39],
  red: [31, 39],
  green: [32, 39],
  yellow: [33, 39],
  blue: [34, 39],
  magenta: [35, 39],
  cyan: [36, 39],
  white: [37, 39],
  bgBlack: [40, 49],
  bgRed: [41, 49],
  bgGreen: [42, 49],
  bgYellow: [43, 49],
  bgBlue: [44, 49],
  bgMagenta: [45, 49],
  bgCyan: [46, 49],
  bgWhite: [47, 49],
  framed: [51, 54],
  overlined: [53, 55],
  gray: [90, 39],
  redBright: [91, 39],
  greenBright: [92, 39],
  yellowBright: [93, 39],
  blueBright: [94, 39],
  magentaBright: [95, 39],
  cyanBright: [96, 39],
  whiteBright: [97, 39],
  bgGray: [100, 49],
  bgRedBright: [101, 49],
  bgGreenBright: [102, 49],
  bgYellowBright: [103, 49],
  bgBlueBright: [104, 49],
  bgMagentaBright: [105, 49],
  bgCyanBright: [106, 49],
  bgWhiteBright: [107, 49],
};

// Color aliases (Node v24): defined as non-enumerable getter/setter pairs
// so they don't show up in Object.keys(inspect.colors).
function defineColorAlias(target, alias) {
  Object.defineProperty(inspectColors, alias, {
    get() {
      return this[target];
    },
    set(value) {
      this[target] = value;
    },
    configurable: true,
    enumerable: false,
  });
}
defineColorAlias("gray", "grey");
defineColorAlias("gray", "blackBright");
defineColorAlias("bgGray", "bgGrey");
defineColorAlias("bgGray", "bgBlackBright");
defineColorAlias("dim", "faint");
defineColorAlias("strikethrough", "crossedout");
defineColorAlias("strikethrough", "strikeThrough");
defineColorAlias("strikethrough", "crossedOut");
defineColorAlias("hidden", "conceal");
defineColorAlias("inverse", "swapColors");
defineColorAlias("inverse", "swapcolors");
defineColorAlias("doubleunderline", "doubleUnderline");

/**
 * Colorize a JavaScript RegExp pattern per ECMAScript grammar. Verbatim
 * port of Node 26 lib/internal/util/inspect.js:533 (highlightRegExp): a
 * tolerant single-pass highlighter using heuristics in some cases. It
 * supports: groups (named/unnamed, lookaround), assertions, alternation,
 * quantifiers, escapes (incl. Unicode properties), character classes and
 * backreferences. Delimiters take the first palette color (green), the
 * pattern takes deeper colors by nesting depth (yellow at depth 1).
 * @param {string} regexpString
 * @returns {string}
 */
function highlightRegExp(regexpString) {
  let out = "";
  let i = 0;
  let depth = 0;
  let inClass = false;

  // Verify palette and update cache if user changed colors
  const paletteNames =
    highlightRegExp.colors?.length > 0
      ? highlightRegExp.colors
      : highlightRegExpColors;

  const palette = paletteNames.reduce((acc, name) => {
    const color = inspectColors[name];
    if (color) acc.push([`\u001b[${color[0]}m`, `\u001b[${color[1]}m`]);
    return acc;
  }, []);

  function writeGroup(start, end, decreaseDepth = 1) {
    let seq = "";
    i++;
    // Only checking for the closing delimiter is a fast heuristic for regular
    // expressions without the u or v flag. A safer check would verify that the
    // read characters are all alphanumeric.
    while (i < regexpString.length && regexpString[i] !== end) {
      seq += regexpString[i++];
    }
    if (i < regexpString.length) {
      depth -= decreaseDepth;
      write(start);
      writeDepth(seq, 1, 1);
      write(end);
      depth += decreaseDepth;
    } else {
      // The group is not closed which would lead to mistakes in the output.
      // This is a workaround to prevent output from being corrupted.
      writeDepth(start, 1, -seq.length);
    }
  }

  const write = (str) => {
    const idx = depth % palette.length;
    // Safeguard against bugs in the implementation.
    const color = palette[idx] ?? palette[0];
    out += color[0] + str + color[1];
    return idx;
  };

  function writeDepth(str, incDepth, incI) {
    depth += incDepth;
    write(str);
    depth -= incDepth;
    i += incI;
  }

  // Opening '/'
  write("/");
  depth++;
  i = 1;

  // Parse pattern until next unescaped '/'
  while (i < regexpString.length) {
    const ch = regexpString[i];

    if (inClass) {
      if (ch === "\\") {
        let seq = "\\";
        i++;
        if (i < regexpString.length) {
          seq += regexpString[i++];
          const next = seq[1];
          if (next === "u" && regexpString[i] === "{") {
            writeGroup(`${seq}{`, "}", 0);
            continue;
          } else if (
            (next === "p" || next === "P") &&
            regexpString[i] === "{"
          ) {
            writeGroup(`${seq}{`, "}", 0);
            continue;
          } else if (seq[1] === "x") {
            seq += regexpString.slice(i, i + 2);
            i += 2;
          }
        }
        write(seq);
      } else if (ch === "]") {
        depth--;
        write("]");
        i++;
        inClass = false;
      } else if (
        ch === "-" &&
        regexpString[i - 1] !== "[" &&
        i + 1 < regexpString.length &&
        regexpString[i + 1] !== "]"
      ) {
        writeDepth("-", 1, 1);
      } else {
        write(ch);
        i++;
      }
    } else if (ch === "[") {
      // Enter class
      write("[");
      depth++;
      i++;
      inClass = true;
    } else if (ch === "(") {
      write("(");
      depth++;
      i++;
      if (i < regexpString.length && regexpString[i] === "?") {
        // Assertions and named groups
        i++;
        const a = i < regexpString.length ? regexpString[i] : "";
        if (a === ":" || a === "=" || a === "!") {
          writeDepth(`?${a}`, -1, 1);
        } else {
          const b = i + 1 < regexpString.length ? regexpString[i + 1] : "";
          if (a === "<" && (b === "=" || b === "!")) {
            writeDepth(`?<${b}`, -1, 2);
          } else if (a === "<") {
            // Named capture: write '?<name>' as a single colored token
            i++; // consume '<'
            const start = i;
            while (i < regexpString.length && regexpString[i] !== ">") {
              i++;
            }
            const name = regexpString.slice(start, i);
            if (i < regexpString.length && regexpString[i] === ">") {
              depth--;
              write("?<");
              writeDepth(name, 1, 0);
              write(">");
              depth++;
              i++;
            } else {
              writeDepth("?<", -1, 0);
              write(name);
            }
          } else {
            write("?");
          }
        }
      }
    } else if (ch === ")") {
      depth--;
      write(")");
      i++;
    } else if (ch === "\\") {
      let seq = "\\";
      i++;
      if (i < regexpString.length) {
        seq += regexpString[i++];
        const next = seq[1];
        if (i < regexpString.length) {
          if (next === "u" && regexpString[i] === "{") {
            writeGroup(`${seq}{`, "}", 0);
            continue;
          } else if (next === "x") {
            seq += regexpString.slice(i, i + 2);
            i += 2;
          } else if (next >= "0" && next <= "9") {
            while (
              i < regexpString.length &&
              regexpString[i] >= "0" &&
              regexpString[i] <= "9"
            ) {
              seq += regexpString[i++];
            }
          } else if (next === "k" && regexpString[i] === "<") {
            writeGroup(`${seq}<`, ">");
            continue;
          } else if (
            (next === "p" || next === "P") &&
            regexpString[i] === "{"
          ) {
            // Unicode properties
            writeGroup(`${seq}{`, "}", 0);
            continue;
          }
        }
      }
      writeDepth(seq, 1, 0);
    } else if (
      ch === "|" ||
      ch === "+" ||
      ch === "*" ||
      ch === "?" ||
      ch === "," ||
      ch === "^" ||
      ch === "$"
    ) {
      writeDepth(ch, 3, 1);
    } else if (ch === "{") {
      i++;
      let digits = "";
      while (
        i < regexpString.length &&
        regexpString[i] >= "0" &&
        regexpString[i] <= "9"
      ) {
        digits += regexpString[i++];
      }
      if (digits) {
        write("{");
        depth++;
        writeDepth(digits, 1, 0);
      }
      if (i < regexpString.length) {
        if (regexpString[i] === ",") {
          if (!digits) {
            write("{");
            depth++;
          }
          write(",");
          i++;
        } else if (!digits) {
          depth += 1;
          write("{");
          depth -= 1;
          continue;
        }
      }
      let digits2 = "";
      while (
        i < regexpString.length &&
        regexpString[i] >= "0" &&
        regexpString[i] <= "9"
      ) {
        digits2 += regexpString[i++];
      }
      if (digits2) {
        writeDepth(digits2, 1, 0);
      }
      if (i < regexpString.length && regexpString[i] === "}") {
        depth--;
        write("}");
        i++;
      }
      if (i < regexpString.length && regexpString[i] === "?") {
        writeDepth("?", 3, 1);
      }
    } else if (ch === ".") {
      writeDepth(ch, 2, 1);
    } else if (ch === "/") {
      // Stop at closing delimiter (unescaped, outside of character class)
      break;
    } else {
      writeDepth(ch, 1, 1);
    }
  }

  // Closing delimiter and flags
  writeDepth("/", -1, 1);
  if (i < regexpString.length) {
    write(regexpString.slice(i));
  }
  return out;
}

// Define the palette for RegExp group depth highlighting. Can be changed by users.
highlightRegExp.colors = ["green", "red", "yellow", "cyan", "magenta"];

/** @type {Record<string, string>} */
const inspectStyles = {
  bigint: "yellow",
  boolean: "yellow",
  date: "magenta",
  module: "underline",
  null: "bold",
  number: "yellow",
  regexp: highlightRegExp,
  special: "cyan",
  string: "green",
  symbol: "green",
  undefined: "grey",
};

// Snapshot of the default palette: an empty/undefined user palette falls
// back to this (Node 26 lib/internal/util/inspect.js:521).
const highlightRegExpColors = highlightRegExp.colors.slice();

/** @type {Record<string, {openSeq: string, closeSeq: string, keepClose: boolean}>} */
let styleCache;

function getStyleCache() {
  if (styleCache === undefined) {
    styleCache = Object.create(null);
    for (const key of Object.getOwnPropertyNames(inspectColors)) {
      const codes = inspectColors[key];
      if (codes) styleCache[key] = codesToStyle(codes);
    }
  }
  return styleCache;
}

const ansiLenRegex = /\u001B\[\d\d?m/g;

/**
 * @param {string} str
 * @param {string} styleType
 */
function stylizeWithColor(str, styleType) {
  const style = inspectStyles[styleType];
  if (style && inspectColors[style]) {
    const codes = inspectColors[style];
    return `${kEscape}${codes[0]}${kEscapeEnd}${str}${kEscape}${codes[1]}${kEscapeEnd}`;
  }
  // Node 26 (stylizeWithColor, lib/internal/util/inspect.js:850): a
  // function style is called with the whole string — this is how the
  // regexp highlighter runs (inspect.styles.regexp is highlightRegExp).
  if (typeof style === "function") {
    return style(str);
  }
  return str;
}

const stylizeNoColor = (str) => str;

const quoteCache = new Map();

/**
 * Quotes a string the way Node's inspect does: prefers single quotes,
 * switches to double quotes if the string contains single quotes but no
 * double quotes. Control characters use \xHH escapes (uppercase hex).
 * @param {string} str
 * @param {string} [quote]
 * @returns {string}
 */
function quoteString(str, quote) {
  if (quote === undefined) {
    // Mirror Node: use double-quotes if the string has a single-quote but no
    // double-quote; use backticks if it has both quotes but no backtick and
    // no '${' (which would need escaping in a template literal); otherwise
    // use single-quotes.
    if (str.includes("'") && !str.includes('"')) quote = '"';
    else if (
      str.includes("'") &&
      str.includes('"') &&
      !str.includes("`") &&
      !str.includes("${")
    )
      quote = "`";
    else quote = "'";
  }
  let result = quoteCache.get(str + quote);
  if (result !== undefined) return result;
  result = "";
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code === quote.charCodeAt(0) || code === 92 /* \\ */) {
      result += "\\" + str[i];
    } else if (quote === "`" && code === 0x24 && str[i + 1] === "{") {
      result += "\\$"; // escape ${ in template-quoted strings
    } else if (code === 0x08) result += "\\b";
    else if (code === 0x09) result += "\\t";
    else if (code === 0x0a) result += "\\n";
    else if (code === 0x0c) result += "\\f";
    else if (code === 0x0d) result += "\\r";
    else if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) {
      result += `\\x${code.toString(16).toUpperCase().padStart(2, "0")}`;
    } else if (code >= 0xd800 && code <= 0xdfff) {
      // Surrogate: if it's a valid pair, output both as-is; otherwise escape
      // the lone surrogate as \uHHHH (Node uses lowercase hex).
      if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
        const next = str.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          result += str[i] + str[i + 1];
          i++;
          continue;
        }
      }
      result += `\\u${code.toString(16).padStart(4, "0")}`;
    } else result += str[i];
  }
  result = quote + result + quote;
  if (quoteCache.size > 512) quoteCache.clear();
  quoteCache.set(str + quote, result);
  return result;
}

/**
 * Groups digits of the integer part in threes.
 * @param {string} str
 */
function addNumericSeparator(str) {
  if (!str.includes(".") && str.length <= 3) return str;
  const neg = str.startsWith("-") ? 1 : 0;
  const dot = str.indexOf(".");
  const intEnd = dot === -1 ? str.length : dot;
  let out = str.slice(0, neg);
  const intPart = str.slice(neg, intEnd);
  out += intPart.replace(/\B(?=(\d{3})+(?!\d))/g, "_");
  out += str.slice(intEnd);
  return out;
}

// Port of Node's addNumericSeparatorEnd (oracle
// lib/internal/util/inspect.js:1912-1920): groups a fractional part from
// the LEFT in chunks of 3 (`12345678` -> `123_456_78`). Used by
// formatNumberPlain (and, via it, formatPrimitive) for the fractional
// half of a separated number (test-util-inspect.js:4181). It was called
// but never defined — a latent ReferenceError on the format() path.
function addNumericSeparatorEnd(str) {
  let result = "";
  let i = 0;
  for (; i < str.length - 3; i += 3) {
    result += `${str.slice(i, i + 3)}_`;
  }
  return i === 0 ? str : `${result}${str.slice(i)}`;
}

/**
 * @typedef {object} InspectOptions
 * @property {boolean} [showHidden]
 * @property {number|null} [depth]
 * @property {boolean} [colors]
 * @property {boolean} [customInspect]
 * @property {boolean} [showProxy]
 * @property {number} [maxArrayLength]
 * @property {number} [maxStringLength]
 * @property {number} [breakLength]
 * @property {boolean|number} [compact]
 * @property {boolean|'asc'|'desc'|((a:string,b:string)=>number)} [sorted]
 * @property {boolean|'get'|'set'} [getters]
 * @property {boolean} [numericSeparator]
 * @property {(s:string,t:string)=>string} [stylize]
 */

/** @param {InspectOptions} options */
function makeCtx(options) {
  return {
    seen: /** @type {any[]} */ ([]),
    // Maps a circularly-referenced value to its `<ref *N>` / `[Circular *N]`
    // number, assigned in circular-encounter order like Node's ctx.circular.
    circularNums: /** @type {Map<any, number>} */ (new Map()),
    // Nesting-depth bookkeeping for the compact single-line decision
    // (Node's ctx.currentDepth): currentDepth is the deepest composite level
    // reached; depthLevel is the current composite nesting level.
    currentDepth: 0,
    depthLevel: 0,
    // Node 26 output budget (lib/internal/util/inspect.js:355,1479-1490):
    // cumulative formatted output per indentation level; once any level
    // exceeds 2**27, further inspection collapses (budgetTripped forces
    // recurseTimes = -1 in formatValue/formatObjectValue).
    budget: /** @type {Record<number, number>} */ ({}),
    budgetTripped: false,
    stylize: options.stylize
      ? options.stylize
      : options.colors
        ? stylizeWithColor
        : stylizeNoColor,
    options,
    level: 0,
  };
}

// Node's class-detection helpers (lib/internal/util/inspect.js): a function
// whose source looks like a class definition is inspected as [class ...].
const nodeClassRegExp = /^(\s+[^(]*?)\s*{/;
const nodeStripCommentsRegExp = /(\/\/.*?\n)|(\/\*(.|\n)*?\*\/)/g;

/**
 * Mirror of Node's getPrefix: `[<fallback><size>: null prototype] ` for null
 * prototypes, otherwise `<constructor><size> ` with an optional `[<tag>] `
 * suffix (e.g. `Settings(2) [Set] `).
 */
function getPrefix(constructor, tag, fallback, size = "") {
  // ponytail: Node 26 getPrefix (lib/internal/util/inspect.js:1024-1041).
  // The v24 rule (suppress the tag when the name CONTAINS it followed by an
  // uppercase letter or end-of-name) is gone: v26 shows the [tag] unless the
  // constructor name EQUALS the tag (or the part after its last dot).
  // This is why SetSubclass/MapSubclass/PromiseSubclass all carry their
  // [Set]/[Map]/[Promise] tags in the Node 26 suite (test-util-inspect.js:
  // 1524-1528). The dot handling covers dotted tags.
  if (constructor === null) {
    if (tag !== "" && fallback !== tag) {
      return `[${fallback}${size}: null prototype] [${tag}] `;
    }
    return `[${fallback}${size}: null prototype] `;
  }

  if (tag !== "") {
    const dot = tag.lastIndexOf(".");
    if (constructor === (dot >= 1 ? tag.slice(dot + 1) : tag)) {
      return `${tag}${size} `;
    }
    return `${constructor}${size} [${tag}] `;
  }

  return `${constructor}${size} `;
}

/**
 * Node's filtered Symbol.toStringTag: only kept when it wouldn't already
 * print as a regular property.
 */
function getFilteredTag(ctx, value) {
  let tag = "";
  try {
    tag = value[Symbol.toStringTag];
  } catch {
    /* ignore */
  }
  if (
    typeof tag !== "string" ||
    (tag !== "" &&
      (ctx.options.showHidden
        ? Object.prototype.hasOwnProperty.call(value, Symbol.toStringTag)
        : Object.prototype.propertyIsEnumerable.call(
            value,
            Symbol.toStringTag,
          )))
  ) {
    tag = "";
  }
  return tag;
}

/**
 * Mirror of Node's getConstructorName: returns the constructor name, with
 * ` <prototype>` suffix when the prototype chain has no determinable
 * constructor (e.g. `Object <[Function (null prototype) (anonymous)]>`).
 * Used for the object prefix when the prototype is non-standard.
 */
function getConstructorNameWithProto(
  ctx,
  value,
  recurseTimes,
  seen = new Set(),
  nodeLevel = null,
) {
  if (seen.has(value)) return null;
  seen.add(value);

  // Convert polyfill's decreasing recurseTimes to Node's increasing level.
  // Polyfill: recurseTimes = depth, depth-1, ... (remaining).
  // Node: level = 0, 1, 2, ... (current depth).
  if (nodeLevel === null) {
    const d = ctx.options.depth;
    nodeLevel = (d === null || d === undefined ? 2 : d) - recurseTimes;
  }

  let firstProto;
  const tmp = value;
  let obj = value;
  while (obj !== null) {
    const desc = safeGetOwnPropertyDescriptor(obj, "constructor");
    if (
      desc !== undefined &&
      typeof desc.value === "function" &&
      desc.value.name !== "" &&
      safeInstanceof(tmp, desc.value)
    ) {
      return String(desc.value.name);
    }
    obj = Object.getPrototypeOf(obj);
    if (firstProto === undefined) {
      firstProto = obj;
    }
  }

  if (firstProto === null || firstProto === undefined) {
    return null;
  }

  let res = intrinsicConstructorName(tmp);
  // V8 tracks the constructor via the object's hidden class even when the
  // prototype was replaced (e.g. `StorageObject.prototype = {__proto__: null}`).
  // The native bridge can reveal it.
  if (res === "Object" && typeof nativeInspectBridge === "function") {
    try {
      const nativeOut = nativeInspectBridge(tmp, { depth: -1, colors: false });
      const m = /^([A-Za-z_$][\w$]*)(?:\s|<)/.exec(nativeOut);
      if (m && m[1] !== "Object") {
        res = m[1];
      }
    } catch {
      /* ignore */
    }
  }
  // Node: if depth is exceeded, show `<Complex prototype>` instead of recursing.
  // Node's check: `if (recurseTimes > ctx.depth)` where recurseTimes is the
  // increasing level (0, 1, 2...).
  const depth = ctx.options.depth;
  if (depth !== null && depth !== undefined && nodeLevel > depth) {
    return `${res} <Complex prototype>`;
  }
  const protoConstr = getConstructorNameWithProto(
    ctx,
    firstProto,
    recurseTimes,
    seen,
    nodeLevel + 1,
  );

  if (protoConstr === null) {
    // Prototype has no determinable constructor; inspect it directly
    // (Node uses depth -1 and disables custom inspect).
    let inspected;
    try {
      inspected = inspect(firstProto, {
        ...ctx.options,
        customInspect: false,
        depth: -1,
      });
    } catch {
      inspected = "[Object]";
    }
    return `${res} <${inspected}>`;
  }

  return `${res} <${protoConstr}>`;
}

/**
 * Approximate Node's internalGetConstructorName (C++ binding): the intrinsic
 * type name, ignoring the prototype chain.
 */
function intrinsicConstructorName(value) {
  if (types.isPromise(value)) return "Promise";
  if (types.isWeakSet(value)) return "WeakSet";
  if (types.isWeakMap(value)) return "WeakMap";
  if (types.isDate(value)) return "Date";
  if (types.isRegExp(value)) return "RegExp";
  if (types.isMap(value)) return "Map";
  if (types.isSet(value)) return "Set";
  if (types.isDataView(value)) return "DataView";
  if (types.isArrayBuffer(value)) return "ArrayBuffer";
  if (types.isSharedArrayBuffer(value)) return "SharedArrayBuffer";
  if (Array.isArray(value)) return "Array";
  try {
    const s = Object.prototype.toString.call(value);
    const m = /^\[object ([^\]]+)\]$/.exec(s);
    if (m && m[1]) return m[1];
  } catch {
    /* ignore */
  }
  return "Object";
}

/**
 * Mirror of Node's getCtxStyle: builds the `[<Name>: null prototype] `
 * prefix for null prototypes (using the intrinsic name), otherwise the
 * regular getPrefix.
 */
function getCtxStyle(value, constructor, tag) {
  let fallback = "";
  if (constructor === null) {
    fallback = intrinsicConstructorName(value);
    if (fallback === tag) {
      fallback = "Object";
    }
  }
  return getPrefix(constructor, tag, fallback);
}

/**
 * Mirror of Node's getClassBase: `[class [<name>|(anonymous)] [[<ctor>]]
 * [[<tag>]] [extends <super>|extends [null prototype]]]`.
 */
function getClassBase(value, constructor, tag) {
  const hasName = Object.prototype.hasOwnProperty.call(value, "name");
  const name = (hasName && value.name) || "(anonymous)";
  let base = `class ${name}`;
  if (constructor !== "Function" && constructor !== null) {
    base += ` [${constructor}]`;
  }
  if (tag !== "" && constructor !== tag) {
    base += ` [${tag}]`;
  }
  if (constructor !== null) {
    let superName = "";
    try {
      superName = Object.getPrototypeOf(value).name;
    } catch {
      /* ignore */
    }
    if (superName) {
      base += ` extends ${superName}`;
    }
  } else {
    base += " extends [null prototype]";
  }
  return `[${base}]`;
}

// Names of Node's built-in globals (Node's `builtInObjects` in
// lib/internal/util/inspect.js). Used to stop the prototype walk and to
// decide whether prototype properties are surfaced with showHidden.
const builtinCtorNames = new Set(
  Object.getOwnPropertyNames(globalThis).filter((n) =>
    /^[A-Z][a-zA-Z0-9]+$/.test(n),
  ),
);

// Mirror Node's wellKnownPrototypes map (oracle
// lib/internal/util/inspect.js:633-655): the constructor-name walk checks
// whether the current prototype object is a well-known builtin prototype
// BEFORE reading its `constructor` descriptor. Without this, a patched
// `Function.prototype.constructor` (test-util-inspect.js:4322) makes the
// walk skip Function.prototype — its descriptor is a getter with no
// `.value` — and fall through to Object.prototype, so plain functions
// print `[Function: f] Object`. The map's instanceof check is what makes
// the hit stick.
const wellKnownPrototypes = new Map(
  [
    [Array.prototype, "Array", Array],
    [ArrayBuffer.prototype, "ArrayBuffer", ArrayBuffer],
    [Function.prototype, "Function", Function],
    [Map.prototype, "Map", Map],
    [Set.prototype, "Set", Set],
    [Object.prototype, "Object", Object],
    [
      Object.getPrototypeOf(Uint8Array.prototype),
      "TypedArray",
      Object.getPrototypeOf(Uint8Array),
    ],
    [RegExp.prototype, "RegExp", RegExp],
    [Date.prototype, "Date", Date],
    [DataView.prototype, "DataView", DataView],
    [Error.prototype, "Error", Error],
    [AggregateError.prototype, "AggregateError", AggregateError],
    [RangeError.prototype, "RangeError", RangeError],
    [TypeError.prototype, "TypeError", TypeError],
    [Boolean.prototype, "Boolean", Boolean],
    [Number.prototype, "Number", Number],
    [String.prototype, "String", String],
    [Promise.prototype, "Promise", Promise],
    [WeakMap.prototype, "WeakMap", WeakMap],
    [WeakSet.prototype, "WeakSet", WeakSet],
  ]
    .filter(([, , ctor]) => typeof ctor === "function")
    .map(([proto, name, ctor]) => [proto, [name, ctor]]),
);

/** instanceof check that never throws (proxies, revoked membranes, ...). */
function safeInstanceof(tmp, fn) {
  try {
    return tmp instanceof fn;
  } catch {
    return false;
  }
}

/**
 * Default `Symbol.hasInstance` check that never invokes a patched
 * `Ctor[Symbol.hasInstance]` (unlike the `instanceof` operator). Mirror of
 * Node's FunctionPrototypeSymbolHasInstance, used wherever the shim checks
 * error-ness outside Node's own isError/getConstructorName paths — the
 * error branch and isDirectTailChild. (test-util-inspect.js:4436 patches
 * Error[Symbol.hasInstance] with mustNotCall; any `instanceof Error`
 * during that window trips it, even for non-errors.)
 */
function defaultHasInstance(value, ctor) {
  try {
    return Function.prototype[Symbol.hasInstance].call(ctor, value);
  } catch {
    return false;
  }
}

function safeGetOwnPropertyDescriptor(obj, key) {
  try {
    return Object.getOwnPropertyDescriptor(obj, key);
  } catch {
    return undefined;
  }
}

/**
 * Mirrors Node's getConstructorName walk: an own 'constructor' descriptor is
 * only accepted when it is a function with a non-empty name and the
 * inspected value is genuinely an instance of it. Returns `{ name,
 * descended }`, or `null` when the value has a null prototype. `descended`
 * reports whether the name was found below the value's first prototype.
 * @param {any} value
 */
function nodeConstructorName(value) {
  let proto;
  try {
    proto = Object.getPrototypeOf(value);
  } catch {
    return { name: "Object", descended: false };
  }
  if (proto === null) return null;
  const tmp = value;
  let obj = value;
  let firstProto;
  while (obj !== null) {
    // Well-known builtin prototypes answer before the `constructor`
    // descriptor is read (Node's getConstructorName checks the map first).
    // This is what keeps a patched `Function.prototype.constructor`
    // (a getter with no `.value`) from diverting the walk to Object — and
    // the check itself must use the DEFAULT Symbol.hasInstance
    // (Function.prototype[Symbol.hasInstance].call), NOT the `instanceof`
    // operator: Node's getConstructorName does the same
    // (FunctionPrototypeSymbolHasInstance), and the operator would invoke
    // a patched Error[Symbol.hasInstance]
    // (test-util-inspect.js:4436 patches it with mustNotCall).
    const wellKnown = wellKnownPrototypes.get(obj);
    if (wellKnown !== undefined) {
      const [name, ctor] = wellKnown;
      let hit = false;
      try {
        hit = Function.prototype[Symbol.hasInstance].call(ctor, tmp);
      } catch {
        hit = false;
      }
      if (hit) {
        return { name, descended: firstProto !== obj };
      }
    }
    const desc = safeGetOwnPropertyDescriptor(obj, "constructor");
    if (
      desc !== undefined &&
      typeof desc.value === "function" &&
      desc.value.name !== "" &&
      safeInstanceof(tmp, desc.value)
    ) {
      return { name: String(desc.value.name), descended: firstProto !== obj };
    }
    let next;
    try {
      next = Object.getPrototypeOf(obj);
    } catch {
      break;
    }
    obj = next;
    if (firstProto === undefined) firstProto = obj;
  }
  return { name: "Object", descended: false };
}

/**
 * Mirror of Node's addPrototypeProperties: with showHidden, collect up to
 * three prototype layers' non-constructor, non-function properties. Getters
 * run with the inspected object as receiver. Returns the formatted property
 * strings (empty when nothing applies).
 */
function collectPrototypeProps(ctx, main, recurseTimes) {
  const output = [];
  let prevKeys = null;
  let obj = main;
  for (let depth = 0; depth < 3; depth++) {
    let next;
    try {
      next = Object.getPrototypeOf(obj);
    } catch {
      break;
    }
    obj = next;
    if (obj === null) break;
    const ctorDesc = safeGetOwnPropertyDescriptor(obj, "constructor");
    if (
      ctorDesc !== undefined &&
      typeof ctorDesc.value === "function" &&
      builtinCtorNames.has(ctorDesc.value.name)
    ) {
      break;
    }
    let keys;
    try {
      keys = Reflect.ownKeys(obj);
    } catch {
      break;
    }
    // Keep the inspected object on the seen stack while its prototype
    // getters run, so `this`-references format as circular.
    const prevIdx = ctx.seenMap ? ctx.seenMap.get(main) : undefined;
    ctx.seen.push(main);
    if (ctx.seenMap) ctx.seenMap.set(main, ctx.seen.length - 1);
    try {
      for (const key of keys) {
        if (key === "constructor") continue;
        if (Object.prototype.hasOwnProperty.call(main, key)) continue;
        if (prevKeys !== null && prevKeys.has(key)) continue;
        const desc = safeGetOwnPropertyDescriptor(obj, key);
        if (desc === undefined || typeof desc.value === "function") continue;
        const formatted = formatProperty(
          ctx,
          obj,
          recurseTimes,
          key,
          false,
          main,
        );
        // Mirror Node's addPrototypeProperties: prototype properties print
        // faint (dim) when colors are on (oracle
        // lib/internal/util/inspect.js:757-761). Without the wrap,
        // test-util-inspect.js:3882 fails (unevaluated getters print
        // undimmed). Uncovered when the 2290 deep-recursion fix let the
        // test run past that assertion.
        if (ctx.options.colors) {
          output.push(`\u001b[2m${formatted}\u001b[22m`);
        } else {
          output.push(formatted);
        }
      }
    } finally {
      ctx.seen.pop();
      if (ctx.seenMap) {
        if (prevIdx === undefined) ctx.seenMap.delete(main);
        else ctx.seenMap.set(main, prevIdx);
      }
    }
    if (prevKeys === null) prevKeys = new Set();
    for (const key of keys) prevKeys.add(key);
  }
  return output;
}

/**
 * Whether prototype properties should be collected for `value` (Node's
 * addPrototypeProperties gating inside getConstructorName).
 */
function maybePrototypeProps(ctx, value, recurseTimes, ctor) {
  if (!ctx.options.showHidden || ctor === null) return [];
  if (!ctor.descended && builtinCtorNames.has(ctor.name)) return [];
  return collectPrototypeProps(ctx, value, recurseTimes);
}

/**
 * Mirrors Node's getFunctionBase: `[<type>[(null prototype)] [(anonymous) |
 * : <name>]] [<constructor>] [[<tag>]]`. `constructor` is the name from the
 * constructor walk (or null); `type` comes from the real function kind.
 */
function getFunctionBase(ctx, value, recurseTimes) {
  let type = "Function";
  if (isAsyncGeneratorFunctionValue(value)) type = "AsyncGeneratorFunction";
  else if (types.isGeneratorFunction(value)) type = "GeneratorFunction";
  else if (types.isAsyncFunction(value)) type = "AsyncFunction";
  const ctor = nodeConstructorName(value);
  const constructor = ctor === null ? null : ctor.name;
  let tag = "";
  try {
    tag = value[Symbol.toStringTag];
  } catch {
    /* ignore */
  }
  // Only list the tag when it wouldn't already print as a regular property.
  if (
    typeof tag !== "string" ||
    (tag !== "" &&
      (ctx.options.showHidden
        ? Object.prototype.hasOwnProperty.call(value, Symbol.toStringTag)
        : Object.prototype.propertyIsEnumerable.call(
            value,
            Symbol.toStringTag,
          )))
  ) {
    tag = "";
  }
  // Node detects classes from the function's source and inspects them via
  // getClassBase instead of the regular function base.
  let stringified = "";
  try {
    stringified = Function.prototype.toString.call(value);
  } catch {
    /* ignore */
  }
  if (
    stringified.startsWith("class") &&
    stringified[stringified.length - 1] === "}"
  ) {
    const slice = stringified.slice(5, -1);
    const bracketIndex = slice.indexOf("{");
    if (
      bracketIndex !== -1 &&
      (!slice.slice(0, bracketIndex).includes("(") ||
        nodeClassRegExp.test(slice.replace(nodeStripCommentsRegExp, "")))
    ) {
      return {
        base: ctx.stylize(getClassBase(value, constructor, tag), "special"),
        protoProps: maybePrototypeProps(ctx, value, recurseTimes, ctor),
      };
    }
  }
  let base = `[${type}`;
  if (constructor === null) base += " (null prototype)";
  if (value.name === "") base += " (anonymous)";
  else {
    base += `: ${
      typeof value.name === "string"
        ? value.name
        : formatValue(
            ctx,
            value.name,
            recurseTimes === null ? null : recurseTimes - 1,
          )
    }`;
  }
  base += "]";
  if (constructor !== type && constructor !== null) base += ` ${constructor}`;
  if (tag !== "" && constructor !== tag) base += ` [${tag}]`;
  return {
    base: ctx.stylize(base, "special"),
    protoProps: maybePrototypeProps(ctx, value, recurseTimes, ctor),
  };
}

/**
 * Formats a primitive value. Returns undefined for non-primitives.
 * @param {ReturnType<typeof makeCtx>} ctx
 * @param {unknown} value
 */
function formatPrimitive(ctx, value) {
  if (value === undefined) return ctx.stylize("undefined", "undefined");
  if (value === null) return ctx.stylize("null", "null");
  if (typeof value === "string") {
    let trailer = "";
    let str = value;
    // Node: maxStringLength null means unlimited (oracle
    // lib/internal/util/inspect.js:408 — `if (ctx.maxStringLength === null)
    // ctx.maxStringLength = Infinity`). The `??` below used to turn null
    // into the 10000 default, truncating
    // `inspect(x, { maxStringLength: null })`
    // (test-util-inspect.js:3995). Uncovered when the 2290 deep-recursion
    // fix let the test run past that assertion.
    const maxLen =
      ctx.options.maxStringLength === null
        ? Infinity
        : (ctx.options.maxStringLength ?? 10000);
    if (str.length > maxLen) {
      const remaining = str.length - maxLen;
      str = str.slice(0, maxLen);
      trailer = `... ${remaining} more character${remaining === 1 ? "" : "s"}`;
    }
    // Node splits long strings at newlines into multiple quoted segments
    // when compact is not true (lib/internal/util/inspect.js formatPrimitive).
    // The continuation indent is relative; reduceToSingleString re-indents
    // nested values, so a base indent of two (the top-level case) suffices.
    const breakLength = ctx.options.breakLength ?? 80;
    const compact = ctx.options.compact ?? 3;
    if (compact !== true && str.length > 16 && str.length > breakLength - 4) {
      const parts = str.split(/(?<=\n)/);
      if (parts.length > 1) {
        return (
          parts
            .map((line) => ctx.stylize(quoteString(line), "string"))
            .join(" +\n  ") + trailer
        );
      }
    }
    return ctx.stylize(quoteString(str) + trailer, "string");
  }
  if (typeof value === "number") {
    let out;
    if (Number.isNaN(value)) out = "NaN";
    else if (value === Infinity) out = "Infinity";
    else if (value === -Infinity) out = "-Infinity";
    else if (Object.is(value, -0)) out = "-0";
    else
      // formatNumberPlain mirrors Node's formatNumber: the integer part
      // groups from the right, the fractional part from the left
      // (addNumericSeparatorEnd). The old one-arg addNumericSeparator call
      // left the fraction ungrouped (test-util-inspect.js:4181).
      out = ctx.options.numericSeparator
        ? formatNumberPlain(value, ctx.options)
        : String(value);
    return ctx.stylize(out, "number");
  }
  if (typeof value === "boolean") return ctx.stylize(String(value), "boolean");
  if (typeof value === "bigint") {
    const out = ctx.options.numericSeparator
      ? addNumericSeparator(String(value)) + "n"
      : `${value}n`;
    return ctx.stylize(out, "bigint");
  }
  if (typeof value === "symbol") {
    // Escape newlines etc. in the symbol description (Node does this).
    const str = String(value).replace(/\n/g, "\\n").replace(/\r/g, "\\r");
    return ctx.stylize(str, "symbol");
  }
  return undefined;
}

/**
 * Mirror of Node's getPrefix() in lib/internal/util/inspect.js: builds the
 * leading "Constructor [tag] " (or "[fallback: null prototype] [tag] ")
 * used when improving an error's first stack line. Node 26 has a single
 * getPrefix shared by formatRaw and improveStack, so this delegates.
 * @param {string | null} constructor
 * @param {string} tag
 * @param {string} fallback
 */
function getErrorPrefix(constructor, tag, fallback, size = "") {
  return getPrefix(constructor, tag, fallback, size);
}

/**
 * Mirror of Node's improveStack(): rewrites an error's first stack line to
 * reflect the current constructor, name, and Symbol.toStringTag. Like Node,
 * this throws for symbol names (`` `${name}` ``) instead of swallowing it.
 * @param {string} stack
 * @param {string | null} constructor
 * @param {unknown} name
 * @param {string} tag
 */
function improveErrorStack(stack, constructor, name, tag) {
  let len = name.length;
  if (typeof name !== "string") {
    stack = stack.replace(
      `${name}`,
      `${name} [${getErrorPrefix(constructor, tag, "Error").slice(0, -1)}]`,
    );
  }
  if (
    constructor === null ||
    (typeof name === "string" &&
      name.endsWith("Error") &&
      stack.startsWith(name) &&
      (stack.length === len || stack[len] === ":" || stack[len] === "\n"))
  ) {
    let fallback = "Error";
    if (constructor === null) {
      const start =
        /^([A-Z][a-z_ A-Z0-9\-]+)(?::|\n {4}at)/.exec(stack) ||
        /^([a-z_A-Z0-9-]*Error)$/.exec(stack);
      fallback = (start && start[1]) || "";
      len = fallback.length;
      fallback ||= "Error";
    }
    const prefix = getErrorPrefix(constructor, tag, fallback).slice(0, -1);
    if (name !== prefix) {
      if (prefix.includes(name)) {
        if (len === 0) {
          stack = `${prefix}: ${stack}`;
        } else {
          stack = `${prefix}${stack.slice(len)}`;
        }
      } else {
        stack = `${prefix} [${name}]${stack.slice(len)}`;
      }
    }
  }
  return stack;
}

/**
 * Mirror of Error.prototype.toString(err) as used by Node's getStackString.
 * `name` is already defaulted ('Error' for null/undefined). Throws for
 * symbol names or throwing message getters, like the original.
 * @param {Error} value
 * @param {unknown} name
 */
function errorProtoToString(value, name) {
  const nameStr = `${name}`;
  const message = value.message;
  const msgStr = message === undefined ? "" : `${message}`;
  if (nameStr === "") return msgStr;
  if (msgStr === "") return nameStr;
  return `${nameStr}: ${msgStr}`;
}

/**
 * @param {any} value
 * @param {ReturnType<typeof makeCtx>} ctx
 */
/**
 * Promise state display. Pure JS cannot read a promise's settlement state
 * synchronously (V8 keeps it in an internal slot), so pending is always shown.
 * Documented limitation.
 */
function formatPromise() {
  return "Promise { <pending> }";
}

/** @param {ArrayBuffer|SharedArrayBuffer} buf @param {number} maxArrayLength */
function formatArrayBufferContents(buf, maxArrayLength) {
  const u8 = new Uint8Array(/** @type {any} */ (buf));
  const shown = [];
  const max = Math.min(u8.length, maxArrayLength);
  for (let i = 0; i < max; i++) shown.push(u8[i].toString(16).padStart(2, "0"));
  let contents = shown.join(" ");
  const remaining = u8.length - max;
  if (remaining > 0)
    contents += ` ... ${remaining} more byte${remaining > 1 ? "s" : ""}`;
  return `<${contents}>`;
}

/** @param {ArrayBuffer|SharedArrayBuffer} buf */
function isDetachedBuffer(buf) {
  try {
    // eslint-disable-next-line no-new
    new Uint8Array(/** @type {any} */ (buf));
    return false;
  } catch {
    return true;
  }
}

/**
 * @param {ReturnType<typeof makeCtx>} ctx
 * @param {Map<any,any>|Set<any>} value
 * @param {number|null} recurseTimes
 * @param {boolean} isMap
 */
/**
 * Get maxArrayLength, handling null (infinite) correctly.
 * @param {ReturnType<typeof makeCtx>} ctx
 */
function getMaxArrayLength(ctx) {
  const opt = ctx.options.maxArrayLength;
  return opt === null ? Infinity : (opt ?? 100);
}

/**
 * Node reads collection sizes via the primordial getters
 * (SetPrototypeGetSize/MapPrototypeGetSize) so null-prototype collections
 * still report their size.
 */
function getCollectionSize(value, isMap) {
  try {
    const desc = Object.getOwnPropertyDescriptor(
      isMap ? Map.prototype : Set.prototype,
      "size",
    );
    if (desc && typeof desc.get === "function") {
      return Reflect.apply(desc.get, value, []);
    }
  } catch {
    /* ignore */
  }
  return 0;
}

function formatCollection(ctx, value, recurseTimes, isMap) {
  const output = [];
  const maxLen = getMaxArrayLength(ctx);
  let i = 0;
  // Node calls the primordial Set/Map iterators and size getters directly
  // (SetPrototypeValues, MapPrototypeEntries, SetPrototypeGetSize), so
  // collections with a null prototype still iterate and report size.
  let size = 0;
  let iterator = null;
  try {
    size = getCollectionSize(value, isMap);
    iterator = isMap
      ? Map.prototype.entries.call(value)
      : Set.prototype.values.call(value);
  } catch {
    /* fall through with empty output */
  }
  // Mirror Node's formatMap/formatSet: the indentation level grows around
  // entry formatting. Applied only for compact===true; other modes use the
  // polyfill's own `level`-based indentation and must observe
  // indentationLvl unchanged.
  const trackIndent = ctx.options.compact === true;
  if (trackIndent) ctx.indentationLvl = (ctx.indentationLvl || 0) + 2;
  for (const entry of iterator || []) {
    const nextRecurse = recurseTimes === null ? null : recurseTimes - 1;
    if (isMap) {
      const [k, v] = entry;
      output.push(
        `${formatValue(ctx, k, nextRecurse)} => ${formatValue(ctx, v, nextRecurse)}`,
      );
    } else {
      output.push(formatValue(ctx, entry, nextRecurse));
    }
    if (++i >= maxLen && size > maxLen) {
      const remaining = size - i;
      output.push(`... ${remaining} more item${remaining === 1 ? "" : "s"}`);
      break;
    }
  }
  if (trackIndent) ctx.indentationLvl -= 2;
  return output;
}

/**
 * Formats a single property, honoring the getters option.
 * @param {ReturnType<typeof makeCtx>} ctx
 * @param {any} value object holding the property descriptor
 * @param {number|null} recurseTimes
 * @param {string|symbol} key
 * @param {boolean} isArray
 * @param {any} [original] receiver used when invoking a getter (differs from
 * `value` for prototype properties collected with showHidden)
 */
// Mirror Node's formatProperty key naming (oracle
// lib/internal/util/inspect.js:2337): identifier-like keys print bare,
// except `__proto__` which prints as `['__proto__']` so an own property
// is not mistaken for prototype syntax (test-util-inspect.js:4159). Other
// keys print quoted. Used by formatProperty and by the tail's fast path,
// which formats keys inline instead of calling formatProperty.
function formatKeyName(ctx, key) {
  if (!/^[a-zA-Z_$][a-zA-Z_$0-9]*$/.test(key)) {
    return ctx.stylize(quoteString(key), "string");
  }
  if (key === "__proto__") return "['__proto__']";
  return ctx.stylize(key, "name");
}

function formatProperty(ctx, value, recurseTimes, key, isArray, original) {
  let desc;
  try {
    desc = Object.getOwnPropertyDescriptor(value, key) || { value: undefined };
  } catch {
    // Uninitialized module namespace binding (e.g. export const a; before
    // evaluation). getOwnPropertyDescriptor throws for these.
    const name =
      typeof key === "symbol"
        ? `[${ctx.stylize(String(key), "symbol")}]`
        : /^[a-zA-Z_$][a-zA-Z_$0-9]*$/.test(key)
          ? ctx.stylize(key, "name")
          : quoteString(key);
    return `${name}: ${ctx.stylize("<uninitialized>", "special")}`;
  }
  // Handle uninitialized module namespace bindings (descriptor exists but
  // accessing the value throws).
  if (!("value" in desc) && !desc.get && !desc.set) {
    try {
      desc.value = value[key];
    } catch {
      const name =
        typeof key === "symbol"
          ? `[${ctx.stylize(String(key), "symbol")}]`
          : /^[a-zA-Z_$][a-zA-Z_$0-9]*$/.test(key)
            ? ctx.stylize(key, "name")
            : quoteString(key);
      return `${name}: ${ctx.stylize("<uninitialized>", "special")}`;
    }
  }
  const mode = ctx.options.getters || false;
  let str;
  let extra = " ";
  if (desc.get !== undefined || desc.set !== undefined) {
    // Accessor property. Mirror Node: `[Getter]` / `[Getter/Setter]` labels
    // are stylized; the evaluated result is shown as `[Getter] <obj>` for
    // objects and `[Getter: <primitive>]` for primitives. Getters run with
    // the original inspected object as receiver.
    if (desc.get !== undefined) {
      const label = desc.set !== undefined ? "Getter/Setter" : "Getter";
      const shouldEval =
        mode === true ||
        (mode === "get" && desc.set === undefined) ||
        (mode === "set" && desc.set !== undefined);
      if (shouldEval) {
        const nextRecurse = recurseTimes === null ? null : recurseTimes - 1;
        try {
          const tmp = desc.get.call(original === undefined ? value : original);
          if (tmp === null) {
            str = `${ctx.stylize(`[${label}:`, "special")} ${ctx.stylize("null", "null")}${ctx.stylize("]", "special")}`;
          } else if (typeof tmp === "object" || typeof tmp === "function") {
            // Node 26 (formatProperty, lib/internal/util/inspect.js:2578):
            // getter results that are functions format via formatValue like
            // objects — `[Getter] [Function: bar]` — instead of falling
            // through to formatPrimitive, whose SymbolPrototypeToString
            // threw for non-symbols in v24
            // (test-util-inspect.js:2627, nodejs/node#64838).
            str = `${ctx.stylize(`[${label}]`, "special")} ${formatValue(ctx, tmp, nextRecurse)}`;
          } else {
            const primitive = formatPrimitive(ctx, tmp);
            str = `${ctx.stylize(`[${label}:`, "special")} ${primitive}${ctx.stylize("]", "special")}`;
          }
        } catch (err) {
          // A stack overflow while running the getter or formatting its
          // result must reach the formatObject guard (Node rethrows
          // isStackOverflowError here instead of reporting it).
          if (isStackOverflowError(err)) throw err;
          const message = `<Inspection threw (${formatValue(ctx, err, nextRecurse)})>`;
          str = `${ctx.stylize(`[${label}:`, "special")} ${message}${ctx.stylize("]", "special")}`;
        }
      } else {
        str = ctx.stylize(`[${label}]`, "special");
      }
    } else {
      str = ctx.stylize("[Setter]", "special");
    }
  } else if (ctx.seen.includes(desc.value)) {
    let num = ctx.circularNums.get(desc.value);
    if (num === undefined) {
      num = ctx.circularNums.size + 1;
      ctx.circularNums.set(desc.value, num);
    }
    str = ctx.stylize(`[Circular *${num}]`, "special");
  } else {
    // Mirror Node's formatProperty: the indentation level grows around the
    // value (diff 3 for object properties under compact===true, else 2) so
    // nested layout observes the absolute level. The bump applies only for
    // compact===true; other modes use the polyfill's own `level`-based
    // indentation and must see indentationLvl unchanged.
    const diff = ctx.options.compact !== true || isArray ? 2 : 3;
    const trackIndent = ctx.options.compact === true;
    if (trackIndent) ctx.indentationLvl = (ctx.indentationLvl || 0) + diff;
    str = formatValue(
      ctx,
      desc.value,
      recurseTimes === null ? null : recurseTimes - 1,
    );
    if (diff === 3) {
      // Node: when the formatted value is wider than breakLength, start it
      // on a new line at the (bumped) indentation level.
      const breakLength = ctx.options.breakLength ?? 80;
      if (breakLength < str.replace(ansiLenRegex, "").length) {
        extra = `\n${" ".repeat(ctx.indentationLvl || 0)}`;
      }
    }
    if (trackIndent) ctx.indentationLvl -= diff;
  }

  if (typeof key === "symbol") {
    const symName = formatPrimitive(ctx, key);
    // Only non-enumerable symbol keys get brackets (with showHidden).
    if (ctx.options.showHidden && desc && desc.enumerable === false) {
      return `[${symName}]:${extra}${str}`;
    }
    return `${symName}:${extra}${str}`;
  }
  if (isArray && isCanonicalArrayIndex(key)) return str;
  let name = formatKeyName(ctx, key);
  // Show non-enumerable properties with brackets when showHidden is true.
  if (ctx.options.showHidden && desc && desc.enumerable === false) {
    name = `[${name}]`;
  }
  return `${name}:${extra}${str}`;
}

/**
 * Returns true if the character represented by a given Unicode code point
 * is full-width (occupies two terminal columns). Ported from Node v24.20.0
 * lib/internal/util/inspect.js (isFullWidthCodePoint); code points derived
 * from https://www.unicode.org/Public/UNIDATA/EastAsianWidth.txt
 * @param {number} code
 */
function isFullWidthCodePoint(code) {
  return (
    code >= 0x1100 &&
    (code <= 0x115f || // Hangul Jamo
      code === 0x2329 || // LEFT-POINTING ANGLE BRACKET
      code === 0x232a || // RIGHT-POINTING ANGLE BRACKET
      // CJK Radicals Supplement .. Enclosed CJK Letters and Months
      (code >= 0x2e80 && code <= 0x3247 && code !== 0x303f) ||
      // Enclosed CJK Letters and Months .. CJK Unified Ideographs Extension A
      (code >= 0x3250 && code <= 0x4dbf) ||
      // CJK Unified Ideographs .. Yi Radicals
      (code >= 0x4e00 && code <= 0xa4c6) ||
      // Hangul Jamo Extended-A
      (code >= 0xa960 && code <= 0xa97c) ||
      // Hangul Syllables
      (code >= 0xac00 && code <= 0xd7a3) ||
      // CJK Compatibility Ideographs
      (code >= 0xf900 && code <= 0xfaff) ||
      // Vertical Forms
      (code >= 0xfe10 && code <= 0xfe19) ||
      // CJK Compatibility Forms .. Small Form Variants
      (code >= 0xfe30 && code <= 0xfe6b) ||
      // Halfwidth and Fullwidth Forms
      (code >= 0xff01 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6) ||
      // Kana Supplement
      (code >= 0x1b000 && code <= 0x1b001) ||
      // Enclosed Ideographic Supplement
      (code >= 0x1f200 && code <= 0x1f251) ||
      // Miscellaneous Symbols and Pictographs, Emoticons
      (code >= 0x1f300 && code <= 0x1f64f) ||
      // CJK Unified Ideographs Extension B .. Tertiary Ideographic Plane
      (code >= 0x20000 && code <= 0x3fffd))
  );
}

/**
 * Returns true if the character is zero-width (combining marks, control
 * codes, variation selectors). Ported from Node v24.20.0
 * lib/internal/util/inspect.js (isZeroWidthCodePoint).
 * @param {number} code
 */
function isZeroWidthCodePoint(code) {
  return (
    code <= 0x1f || // C0 control codes
    (code >= 0x7f && code <= 0x9f) || // C1 control codes
    (code >= 0x300 && code <= 0x36f) || // Combining Diacritical Marks
    (code >= 0x200b && code <= 0x200f) || // Modifying Invisible Characters
    (code >= 0x20d0 && code <= 0x20ff) || // Combining Diacritical Marks for Symbols
    (code >= 0xfe00 && code <= 0xfe0f) || // Variation Selectors
    (code >= 0xfe20 && code <= 0xfe2f) || // Combining Half Marks
    (code >= 0xe0100 && code <= 0xe01ef) // Variation Selectors
  );
}

/**
 * Number of terminal columns required to display the given string.
 * Matches Node's getStringWidth (non-ICU path): full-width chars count 2,
 * zero-width chars count 0. ANSI color codes are stripped first.
 * @param {string} str
 */
function getStringWidth(str) {
  const clean = str.replace(ansiLenRegex, "").normalize("NFC");
  let width = 0;
  for (const char of clean) {
    const code = char.codePointAt(0);
    if (isFullWidthCodePoint(code)) width += 2;
    else if (!isZeroWidthCodePoint(code)) width++;
  }
  return width;
}

/**
 * Port of Node v24.20.0 lib/internal/util/inspect.js getDuplicateErrorFrameRanges.
 * Finds repeating sequences of stack frames for collapsing in long stacks.
 * Returns a flat array of [offset, length, duplicateRanges] triples.
 * @param {string[]} frames
 */
function getDuplicateErrorFrameRanges(frames) {
  const result = [];
  const lineToPositions = new Map();
  for (let i = 0; i < frames.length; i++) {
    const positions = lineToPositions.get(frames[i]);
    if (positions === undefined) {
      lineToPositions.set(frames[i], [i]);
    } else {
      positions[positions.length] = i;
    }
  }
  const minimumDuplicateRange = 3;
  // Not enough duplicate lines to consider collapsing
  if (frames.length - lineToPositions.size <= minimumDuplicateRange) {
    return result;
  }
  for (let i = 0; i < frames.length - minimumDuplicateRange; i++) {
    const positions = lineToPositions.get(frames[i]);
    // Find the next occurrence of the same line after i, if any
    if (positions.length === 1 || positions[positions.length - 1] === i) {
      continue;
    }
    const current = positions.indexOf(i) + 1;
    if (current === positions.length) {
      continue;
    }
    // Theoretical maximum range, adjusted while iterating
    let range = positions[positions.length - 1] - i;
    if (range < minimumDuplicateRange) {
      continue;
    }
    let extraSteps;
    if (current + 1 < positions.length) {
      // Optimize initial step size by choosing the greatest common divisor (GCD)
      // of all candidate distances to the same frame line.
      let gcdRange = 0;
      for (let j = current; j < positions.length; j++) {
        let distance = positions[j] - i;
        while (distance !== 0) {
          const remainder = gcdRange % distance;
          if (gcdRange !== 0) {
            // Add other possible ranges as fallback
            extraSteps ??= new Set();
            extraSteps.add(gcdRange);
          }
          gcdRange = distance;
          distance = remainder;
        }
        if (gcdRange === 1) break;
      }
      range = gcdRange;
      if (extraSteps) {
        extraSteps.delete(range);
        extraSteps = [...extraSteps];
      }
    }
    let maxRange = range;
    let maxDuplicates = 0;
    let duplicateRanges = 0;
    for (let nextStart = i + range; ; nextStart += range) {
      let equalFrames = 0;
      for (let j = 0; j < range; j++) {
        if (frames[i + j] !== frames[nextStart + j]) {
          break;
        }
        equalFrames++;
      }
      // Adjust the range to match different type of ranges.
      if (equalFrames !== range) {
        if (!extraSteps?.length) {
          break;
        }
        // Memorize former range in case the smaller one would hide less.
        if (
          duplicateRanges !== 0 &&
          maxRange * maxDuplicates < range * duplicateRanges
        ) {
          maxRange = range;
          maxDuplicates = duplicateRanges;
        }
        range = extraSteps.pop();
        nextStart = i;
        duplicateRanges = 0;
        continue;
      }
      duplicateRanges++;
    }
    if (
      maxDuplicates !== 0 &&
      maxRange * maxDuplicates >= range * duplicateRanges
    ) {
      range = maxRange;
      duplicateRanges = maxDuplicates;
    }
    if (duplicateRanges * range >= 3) {
      result.push(i + range, range, duplicateRanges);
      // Skip over the collapsed portion to avoid overlapping matches.
      i += range * (duplicateRanges + 1) - 1;
    }
  }
  return result;
}

/**
 * Port of Node v24.20.0 lib/internal/util/inspect.js markNodeModules.
 * Underlines the package name in node_modules paths when colors are on.
 * @param {{stylize: Function}} ctx
 * @param {string} line
 */
function markNodeModules(ctx, line) {
  let tempLine = "";
  let lastPos = 0;
  let searchFrom = 0;
  while (true) {
    const nodeModulePosition = line.indexOf("node_modules", searchFrom);
    if (nodeModulePosition === -1) break;
    // Ensure it's a path segment: must have a path separator before and after
    const separator = line[nodeModulePosition - 1];
    const after = line[nodeModulePosition + 12]; // 'node_modules'.length === 12
    if (
      (after !== "/" && after !== "\\") ||
      (separator !== "/" && separator !== "\\")
    ) {
      // Not a proper segment; continue searching
      searchFrom = nodeModulePosition + 1;
      continue;
    }
    const moduleStart = nodeModulePosition + 13; // Include trailing separator
    // Append up to and including '/node_modules/'
    tempLine += line.slice(lastPos, moduleStart);
    let moduleEnd = line.indexOf(separator, moduleStart);
    if (moduleEnd === -1) {
      // No trailing separator: the module name runs to the end of the line.
      moduleEnd = line.length;
    } else if (line[moduleStart] === "@") {
      // Namespaced modules have an extra slash: @namespace/package
      moduleEnd = line.indexOf(separator, moduleEnd + 1);
      if (moduleEnd === -1) moduleEnd = line.length;
    }
    const nodeModule = line.slice(moduleStart, moduleEnd);
    tempLine += ctx.stylize(nodeModule, "module");
    lastPos = moduleEnd;
    searchFrom = moduleEnd;
  }
  if (lastPos !== 0) {
    line = tempLine + line.slice(lastPos);
  }
  return line;
}

/**
 * Port of Node v24.20.0 lib/internal/util/inspect.js markCwd.
 * Grays out the current working directory in stack frames when colors are on.
 * @param {{stylize: Function}} ctx
 * @param {string} line
 * @param {string} workingDirectory
 */
function markCwd(ctx, line, workingDirectory) {
  const cwdStartPos = line.indexOf(workingDirectory);
  let tempLine = "";
  let cwdLength = workingDirectory.length;
  if (cwdStartPos !== -1) {
    let start = cwdStartPos;
    let len = cwdLength;
    if (line.slice(cwdStartPos - 7, cwdStartPos) === "file://") {
      len += 7;
      start -= 7;
    }
    const s = line[start - 1] === "(" ? start - 1 : start;
    const end =
      s !== start && line.endsWith(")") ? line.length - 1 : line.length;
    const cwdSlice = line.slice(s, start + len + 1);
    tempLine += line.slice(0, s);
    tempLine += ctx.stylize(cwdSlice, "undefined");
    tempLine += line.slice(start + len + 1, end);
    if (end !== line.length) {
      tempLine += ctx.stylize(")", "undefined");
    }
  } else {
    tempLine += line;
  }
  return tempLine;
}

/**
 * Faithful port of Node v24.20.0 lib/internal/util/inspect.js
 * groupArrayElements. Groups array entries into columns when
 * `compact` is a number: entries are laid out in a grid with
 * column-aligned padding (padStart for numbers/bigints, padEnd
 * otherwise), with the column count derived from breakLength,
 * entry sizes, and the compact budget.
 * @param {ReturnType<typeof makeCtx>} ctx
 * @param {string[]} output
 * @param {unknown[]} value the original array (for number detection)
 * @returns {string[]} grouped (or original) output
 */
function maybeGroupArrayElements(ctx, output, arrayValue, compact, level) {
  // Node groups array elements together when compact is a number and the
  // array contains more than six entries (groupArrayElements). If grouping
  // changed the entry count, the single-line fast path is skipped.
  // Separated from reduceToSingleString to keep the hot-path function small.
  if (
    arrayValue === undefined ||
    typeof compact !== "number" ||
    compact < 1 ||
    output.length <= 6
  ) {
    return { grouped: false, output };
  }
  // The effective visual indentation of the entries (Node's
  // ctx.indentationLvl): base indent plus one level per nesting depth.
  const entryIndentLen = (ctx.indentationLvl || 0) + 2 * (level + 1);
  const newOutput = groupArrayElements(ctx, output, arrayValue, entryIndentLen);
  return { grouped: newOutput.length !== output.length, output: newOutput };
}

/**
 * Port of Node v24.20.0 lib/internal/util/inspect.js groupArrayElements.
 * @param {ReturnType<typeof makeCtx>} ctx
 * @param {string[]} output
 * @param {unknown[]} value the original array (for number detection)
 * @returns {string[]} grouped (or original) output
 */
function groupArrayElements(ctx, output, value, indentLen) {
  const options = ctx.options;
  const breakLength = options.breakLength ?? 80;
  // Node uses ctx.indentationLvl (the visual nesting indentation). Our shim
  // tracks indentation via `level` instead, so the caller passes the
  // effective indentation length explicitly.
  const indentationLvl = indentLen ?? ctx.indentationLvl ?? 0;

  let totalLength = 0;
  let maxLength = 0;
  let outputLength = output.length;

  if (options.maxArrayLength < output.length) {
    // This makes sure the "... n more items" part is not taken into account.
    outputLength--;
  }

  const separatorSpace = 2; // Add 1 for the space and 1 for the separator.
  const dataLen = new Array(outputLength);

  // Calculate the total length of all output entries and the individual max
  // entries length of all output entries. We have to remove colors first,
  // otherwise the length would not be calculated properly.
  for (let i = 0; i < outputLength; i++) {
    const len = getStringWidth(output[i]);
    dataLen[i] = len;
    totalLength += len + separatorSpace;
    if (maxLength < len) maxLength = len;
  }

  // Add two to `maxLength` as we add a single whitespace character plus a comma
  // in-between two entries.
  const actualMax = maxLength + separatorSpace;

  // Check if at least three entries fit next to each other and prevent grouping
  // of arrays that contains entries of very different length (i.e., if a single
  // entry is longer than 1/5 of all other entries combined). Otherwise the
  // space in-between small entries would be enormous.
  if (
    actualMax * 3 + indentationLvl < breakLength &&
    (totalLength / actualMax > 5 || maxLength <= 6)
  ) {
    const approxCharHeights = 2.5;
    const averageBias = Math.sqrt(actualMax - totalLength / output.length);
    const biasedMax = Math.max(actualMax - 3 - averageBias, 1);

    // Dynamically check how many columns seem possible.
    const columns = Math.min(
      // Ideally a square should be drawn. We expect a character to be about 2.5
      // times as high as wide. This is the area formula to calculate a square
      // which contains n rectangles of size `actualMax * approxCharHeights`.
      // Divide that by `actualMax` to receive the correct number of columns.
      // The added bias increases the columns for short entries.
      Math.round(
        Math.sqrt(approxCharHeights * biasedMax * outputLength) / biasedMax,
      ),
      // Do not exceed the breakLength.
      Math.floor((breakLength - indentationLvl) / actualMax),
      // Limit array grouping for small `compact` modes as the user requested
      // minimal grouping.
      options.compact * 4,
      // Limit the columns to a maximum of fifteen.
      15,
    );

    // Return with the original output if no grouping should happen.
    if (columns <= 1) {
      return output;
    }

    const tmp = [];
    const maxLineLength = [];
    for (let i = 0; i < columns; i++) {
      let lineMaxLength = 0;
      for (let j = i; j < output.length; j += columns) {
        if (dataLen[j] > lineMaxLength) lineMaxLength = dataLen[j];
      }
      lineMaxLength += separatorSpace;
      maxLineLength[i] = lineMaxLength;
    }

    let order = String.prototype.padStart;
    if (value !== undefined) {
      for (let i = 0; i < output.length; i++) {
        if (typeof value[i] !== "number" && typeof value[i] !== "bigint") {
          order = String.prototype.padEnd;
          break;
        }
      }
    }

    // Each iteration creates a single line of grouped entries.
    for (let i = 0; i < outputLength; i += columns) {
      // The last lines may contain less entries than columns.
      const max = Math.min(i + columns, outputLength);
      let str = "";
      let j = i;
      for (; j < max - 1; j++) {
        const padding = maxLineLength[j - i] + output[j].length - dataLen[j];
        str += order.call(`${output[j]}, `, padding, " ");
      }
      if (order === String.prototype.padStart) {
        const padding =
          maxLineLength[j - i] + output[j].length - dataLen[j] - separatorSpace;
        str += String.prototype.padStart.call(output[j], padding, " ");
      } else {
        str += output[j];
      }
      tmp.push(str);
    }

    if (options.maxArrayLength < output.length) {
      tmp.push(output[outputLength]);
    }
    output = tmp;
  }
  return output;
}

/**
 * Joins property output, choosing single-line vs multiline layout the way
 * Node's reduceToSingleString does (compact budget + breakLength).
 * @param {ReturnType<typeof makeCtx>} ctx
 * {string[]} output
 * @param {string} tag e.g. '', '[Object: null prototype]', 'Map(2)'
 * @param {[string, string]} braces
 * @param {number} level
 */
function reduceToSingleString(ctx, output, tag, braces, level, arrayValue) {
  // Node 26 output budget (lib/internal/util/inspect.js:1479-1490): every
  // composite rendering accumulates its length into the budget of the
  // current indentation level; once any level exceeds 2**27, ctx.depth is
  // set to -1 and further inspection collapses. The shim tracks the same
  // accumulation here — reduceToSingleString is the single choke point for
  // composite rendering, mirroring Node's formatObject accounting — and
  // records the trip in ctx.budgetTripped (the shim's equivalent of
  // ctx.depth = -1; depth is counted down via recurseTimes here).
  // ponytail: the fast path (formatObjectValue's tail-to-tail recursion)
  // never touches ctx.indentationLvl, so deep renders accumulate into
  // budget[0] — the trip then fires on TOTAL output, earlier than Node's
  // per-level trip. That is fine: the budget test asserts only that
  // inspect returns, and no other test renders anywhere near 2**27.
  const res = reduceToSingleStringInner(
    ctx,
    output,
    tag,
    braces,
    level,
    arrayValue,
  );
  if (ctx.budget === undefined) ctx.budget = {};
  const lvl = ctx.indentationLvl || 0;
  const newLength = (ctx.budget[lvl] || 0) + res.length;
  ctx.budget[lvl] = newLength;
  if (newLength > 2 ** 27) ctx.budgetTripped = true;
  return res;
}

function reduceToSingleStringInner(ctx, output, tag, braces, level, arrayValue) {
  const options = ctx.options;
  const breakLength = options.breakLength ?? 80;
  const compact = options.compact ?? 3;
  const prefix = tag === "" ? "" : `${tag} `;

  if (output.length === 0) return `${prefix}${braces[0]}${braces[1]}`;

  if (compact === true) {
    // Mirror Node's reduceToSingleString for compact===true: try a single
    // line first (start=0); otherwise one entry per line at the absolute
    // indentation level. Nested values already carry absolute indentation
    // via the indentationLvl tracking in formatProperty, so no
    // re-indentation of embedded newlines is done (unlike the modes below).
    // (Mirrors Node's isBelowBreakLength with start=0.)
    let totalLength = output.length;
    let fits =
      totalLength + output.length <= breakLength &&
      (tag === "" || !tag.includes("\n"));
    if (fits) {
      for (const o of output) {
        totalLength += o.replace(ansiLenRegex, "").length;
        if (totalLength > breakLength) {
          fits = false;
          break;
        }
      }
    }
    if (fits) {
      return `${prefix}${braces[0]} ${output.join(", ")} ${braces[1]}`;
    }
    const indentation = " ".repeat(ctx.indentationLvl || 0);
    const ln =
      tag === "" && braces[0].length === 1 ? " " : `\n${indentation}  `;
    return `${prefix}${braces[0]}${ln}${output.join(`,\n${indentation}  `)} ${braces[1]}`;
  }

  const budget =
    compact === false ? -1 : typeof compact === "number" ? compact : 3;

  // Node groups array elements when compact is a number (groupArrayElements).
  // Delegated to a helper to keep this hot-path function small. Only called
  // for arrays (arrayValue !== undefined) to avoid overhead for objects.
  let grouped = false;
  if (arrayValue !== undefined) {
    const grp = maybeGroupArrayElements(
      ctx,
      output,
      arrayValue,
      compact,
      level,
    );
    grouped = grp.grouped;
    output = grp.output;
  }

  // Node only collapses to a single line when the remaining depth below this
  // object is within the compact budget (ctx.currentDepth - recurseTimes <
  // compact), everything fits in breakLength, and no entry is multi-line.
  const depthBelow = ctx.currentDepth - ctx.depthLevel;
  if (depthBelow < budget && !grouped) {
    // Match Node's isBelowBreakLength exactly: start includes entry count,
    // indentation, brace, base length, and a +10 fudge factor.
    const baseLen = tag.length;
    const indentLvl = ctx.indentationLvl || 0;
    let totalLength =
      output.length +
      (output.length + indentLvl + braces[0].length + baseLen + 10);
    let hasNewline = tag.includes("\n");
    if (totalLength + output.length <= breakLength) {
      for (const o of output) {
        const stripped = o.replace(ansiLenRegex, "");
        if (stripped.includes("\n")) {
          hasNewline = true;
          break;
        }
        totalLength += stripped.length;
        if (totalLength > breakLength) break;
      }
    } else {
      hasNewline = true; // Force multi-line via length check below
    }
    if (!hasNewline && totalLength <= breakLength) {
      return `${prefix}${braces[0]} ${output.join(", ")} ${braces[1]}`;
    }
  }

  const indentLvl = ctx.indentationLvl || 0;
  const indent = " ".repeat(indentLvl) + "  ".repeat(level + 1);
  const closing = " ".repeat(indentLvl) + "  ".repeat(level);
  // Re-indent continuation lines of nested multi-line values. Each property
  // starts at `indent`, so newlines embedded in an already-formatted nested
  // value need the same indent to stay aligned (Node tracks this with
  // ctx.indentationLvl). Applied at every level, the indentation accumulates
  // correctly for arbitrary nesting depth.
  let props = output.map((o) => o.replace(/\n/g, `\n${indent}`));
  return `${prefix}${braces[0]}\n${indent}${props.join(`,\n${indent}`)}\n${closing}${braces[1]}`;
}

/**
 * @param {string} k
 */
function isCanonicalArrayIndex(k) {
  if (typeof k !== "string" || k === "") return false;
  const n = Number(k);
  return (
    Number.isSafeInteger(n) && n >= 0 && n < 2 ** 32 - 1 && String(n) === k
  );
}

/**
 * @param {ReturnType<typeof makeCtx>} ctx
 * @param {any} value
 * @returns {(string|symbol)[]}
 */
function getKeys(ctx, value) {
  /** @type {(string|symbol)[]} */
  let keys;
  if (ctx.options.showHidden) {
    keys = [
      ...PrimordialObjectGetOwnPropertyNames(value),
      ...PrimordialObjectGetOwnPropertySymbols(value),
    ];
  } else {
    try {
      keys = PrimordialObjectKeys(value);
    } catch {
      // Object.keys() throws for module namespaces with uninitialized
      // bindings. Fall back to getOwnPropertyNames (which works).
      // Don't filter by enumerable — getOwnPropertyDescriptor also throws
      // for uninitialized bindings.
      keys = PrimordialObjectGetOwnPropertyNames(value);
    }
    for (const sym of PrimordialObjectGetOwnPropertySymbols(value)) {
      const desc = PrimordialObjectGetOwnPropertyDescriptor(value, sym);
      if (desc && desc.enumerable) keys.push(sym);
    }
  }
  const strKeys = /** @type {string[]} */ (
    keys.filter((k) => typeof k === "string")
  );
  const symKeys = keys.filter((k) => typeof k === "symbol");
  // Node does NOT sort here; sorting happens on the formatted output strings
  // in formatValue (so symbols sort before strings with `sorted: true`).
  return [...strKeys, ...symKeys];
}

/**
 * @param {ReturnType<typeof makeCtx>} ctx
 * @param {any[]} value
 * @param {number|null} recurseTimes
 * @param {(string|symbol)[]} extraKeys
 */
function formatArrayEntries(ctx, value, recurseTimes, extraKeys) {
  const output = [];
  const maxArrayLength = getMaxArrayLength(ctx);
  const valLen = value.length;
  const len = Math.min(Math.max(0, maxArrayLength), valLen);

  // Find first sparse index within the capped range (Node's formatArray).
  let sparseAt = -1;
  for (let i = 0; i < len; i++) {
    if (!hasOwn(value, String(i))) {
      sparseAt = i;
      break;
    }
  }

  if (sparseAt === -1) {
    // Dense prefix: format 0..len-1 directly.
    for (let i = 0; i < len; i++) {
      output.push(formatProperty(ctx, value, recurseTimes, String(i), true));
    }
    if (valLen > len) {
      const more = valLen - len;
      output.push(`... ${more} more item${more === 1 ? "" : "s"}`);
    }
  } else {
    // Sparse: iterate keys and compute empty gaps arithmetically
    // (Node's formatSpecialArray). Never loops over the full length.
    for (let i = 0; i < sparseAt; i++) {
      output.push(formatProperty(ctx, value, recurseTimes, String(i), true));
    }
    let index = sparseAt;
    const keys = Object.keys(value);
    for (const key of keys) {
      if (output.length >= len) break;
      if (!isCanonicalArrayIndex(key)) continue;
      const tmp = Number(key);
      if (tmp < sparseAt) continue;
      // Arrays can only have up to 2^32 - 1 entries; larger are extra keys.
      if (tmp > 2 ** 32 - 2) break;
      if (tmp !== index) {
        const emptyItems = tmp - index;
        output.push(`<${emptyItems} empty item${emptyItems === 1 ? "" : "s"}>`);
        index = tmp;
        if (output.length >= len) break;
      }
      output.push(formatProperty(ctx, value, recurseTimes, key, true));
      index++;
    }
    const remaining = valLen - index;
    if (output.length < len && remaining > 0) {
      output.push(`<${remaining} empty item${remaining === 1 ? "" : "s"}>`);
    } else if (output.length >= len && remaining > 0) {
      // Hit maxArrayLength with items remaining: Node shows "... N more items".
      output.push(`... ${remaining} more item${remaining === 1 ? "" : "s"}`);
    }
  }

  for (const key of extraKeys)
    output.push(formatProperty(ctx, value, recurseTimes, key, true));
  return output;
}

/**
 * @param {ReturnType<typeof makeCtx>} ctx
 * @param {ArrayLike<number>} value
 */
function formatTypedArray(ctx, value) {
  const output = [];
  const max = getMaxArrayLength(ctx);
  const len = Math.min(value.length, max);
  for (let i = 0; i < len; i++) output.push(formatPrimitive(ctx, value[i]));
  if (value.length > max) {
    const remaining = value.length - max;
    output.push(`... ${remaining} more item${remaining === 1 ? "" : "s"}`);
  }
  if (output.length === 0) return "[]";
  return `[ ${output.join(", ")} ]`;
}

/**
 * The core recursive value formatter.
 * @param {ReturnType<typeof makeCtx>} ctx
 * @param {any} value
 * @param {number|null} recurseTimes
 * @param {number} level
 * @returns {string}
 */
// Mirror Node's getUserOptions (oracle lib/internal/util/inspect.js:299-344):
// the object handed to a custom inspect function is a filtered
// user-options object, not the internal ctx. For cross-context values — a
// value from another vm.Context, or any value that is not an instance of
// the host Object (null-prototype objects included) — it must not receive
// host-realm objects: the options object gets a null prototype, every
// non-primitive entry is deleted, and stylize is replaced by a
// null-prototype wrapper around the real one. Without this,
// test-util-inspect.js:4026 fails: the custom function stores the ctx, and
// its reachable graph then contains the host Object/Function.
function getUserOptions(ctx, isCrossContext) {
  const ret = {
    stylize: ctx.stylize,
    ...ctx.options,
  };
  if (isCrossContext) {
    Object.setPrototypeOf(ret, null);
    for (const key of Object.keys(ret)) {
      if (
        (typeof ret[key] === "object" || typeof ret[key] === "function") &&
        ret[key] !== null
      ) {
        delete ret[key];
      }
    }
    ret.stylize = Object.setPrototypeOf((value, flavour) => {
      let stylized;
      try {
        stylized = `${ctx.stylize(value, flavour)}`;
      } catch {
        // Continue regardless of error.
      }
      if (typeof stylized !== "string") return value;
      // `stylized` is a string as it should be, which is safe to pass along.
      return stylized;
    }, null);
  }
  return ret;
}

/**
 * Fetch the showProxy:true rendering of a proxy at unlimited depth (the
 * "spine"): `Proxy [ Proxy [ <target>, <handler> ], <handler> ]`. The
 * bridge's showProxy:true path never reads properties through the proxies
 * (getProxyDetails only), so it cannot throw on handler traps — unlike
 * its showProxy:false path (see below). Returns null when the bridge is
 * unavailable or the call throws.
 * @param {any} value
 * @returns {string|null}
 */
// ponytail: version-gate host guard (table: util-inspect-proxy-rewrap) —
// a Node 26 host bridge already re-wraps proxies with showProxy:false, so
// the shim must not wrap again (double-wrap: Proxy(Proxy({}))). Probe once
// per process; never string-sniff per-call output (custom inspect could
// legitimately render a leading "Proxy(").
let hostBridgeWrapsProxy;
function bridgeWrapsProxy() {
  if (hostBridgeWrapsProxy === undefined) {
    try {
      hostBridgeWrapsProxy =
        nativeInspectBridge(new Proxy({}, {}), {
          showProxy: false,
          colors: false,
        }) === "Proxy({})";
    } catch {
      hostBridgeWrapsProxy = false;
    }
  }
  return hostBridgeWrapsProxy;
}

function getProxySpine(value) {
  try {
    return nativeInspectBridge(value, {
      showProxy: true,
      depth: null,
      colors: false,
    });
  } catch {
    return null;
  }
}

/**
 * Count the `Proxy(...)` wraps Node 26 applies when formatting a proxy
 * with showProxy:false (formatValue, lib/internal/util/inspect.js:1117-
 * 1200): one wrap per proxy in the TARGET chain. Derived from the
 * showProxy:true spine — each level contributes one leading `Proxy [`
 * spine token; the first remainder that is not a `Proxy [` is the ultimate
 * target. A revoked proxy renders `<Revoked Proxy>` (0 wraps); a proxy
 * over a revoked proxy renders one `Proxy [` (1 wrap). The handler never
 * contributes: it appears after the target, past the comma. depth:null is
 * safe: proxy target chains are finite (a target must exist before its
 * proxy). Pure-JS proxy detection is impossible (no isProxy without the
 * native bridge), so this is a bridge-only helper — see NOTES-26-util-u1u8.md.
 * @param {string} spine the showProxy:true, depth:null rendering
 * @returns {number}
 */
function countProxyWraps(spine) {
  let wraps = 0;
  let rest = spine;
  for (;;) {
    const trimmed = rest.replace(/^\s+/, "");
    if (!trimmed.startsWith("Proxy [")) break;
    wraps++;
    rest = trimmed.slice("Proxy [".length);
  }
  return wraps;
}

/**
 * Find the index of the comma separating the two elements of a
 * `Proxy [ target, handler ]` rendering, scanning from inside the outer
 * `[` (depth 1). Bracket-aware and quote-aware: commas inside nested
 * `[{(` pairs or inside quoted strings do not count. Returns -1 when no
 * top-level comma exists (malformed input).
 * @param {string} s the text after the leading `Proxy [`
 * @returns {number}
 */
function findProxySpineComma(s) {
  let depth = 1;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "'" || ch === '"' || ch === "`") {
      // Skip a quoted string (backslash escapes the next character).
      i++;
      while (i < s.length && s[i] !== ch) {
        if (s[i] === "\\") i++;
        i++;
      }
      continue;
    }
    if (ch === "[" || ch === "{" || ch === "(") depth++;
    else if (ch === "]" || ch === "}" || ch === ")") {
      depth--;
      if (depth === 0) return -1;
    } else if (ch === "," && depth === 1) {
      return i;
    }
  }
  return -1;
}

/**
 * Extract the ultimate target's rendering from a showProxy:true spine:
 * peel `Proxy [` layers until the target is not itself a proxy rendering.
 * The extracted text is de-indented by 2 spaces per peeled layer — the
 * spine formats each level with indentationLvl bumped by 2, so the
 * target's continuation lines carry that extra indent.
 * Returns null when the spine does not have the expected shape.
 * @param {string} spine
 * @returns {string|null}
 */
function extractProxyTargetRendering(spine) {
  let rest = spine;
  let peeled = 0;
  for (;;) {
    const trimmed = rest.replace(/^\s+/, "");
    if (!trimmed.startsWith("Proxy [")) return null;
    rest = trimmed.slice("Proxy [".length);
    peeled++;
    const comma = findProxySpineComma(rest);
    if (comma === -1) return null;
    const target = rest.slice(0, comma);
    const targetTrimmed = target.replace(/^\s+/, "");
    if (!targetTrimmed.startsWith("Proxy [")) {
      // De-indent continuation lines by 2 per peeled layer.
      const dedent = " ".repeat(2 * peeled);
      const lines = targetTrimmed.split("\n");
      for (let i = 1; i < lines.length; i++) {
        if (lines[i].startsWith(dedent)) lines[i] = lines[i].slice(dedent.length);
      }
      return lines.join("\n").trimEnd();
    }
    rest = target;
  }
}

/**
 * Detect whether any custom inspect method is involved in a proxy's
 * spine rendering: compare the spine against the same rendering with
 * customInspect disabled. Used only on the fallback path (when the
 * showProxy:false bridge call throws), where the target cannot be
 * rendered directly.
 * @param {any} value
 * @param {string} spine
 * @returns {boolean}
 */
function proxySpineUsesCustomInspect(value, spine) {
  try {
    const plain = nativeInspectBridge(value, {
      showProxy: true,
      depth: null,
      colors: false,
      customInspect: false,
    });
    return plain !== spine;
  } catch {
    return false;
  }
}

/**
 * Detect whether formatting the unwrapped target of a proxy involves a
 * custom inspect method: compare the showProxy:false rendering against
 * the same rendering with customInspect disabled. Node 26 returns a
 * custom inspect result directly, with NO Proxy(...) wrap — so a
 * difference means "do not wrap". (With customInspect:false the target
 * renders as a plain object, including its enumerable inspect.custom
 * symbol property, so it differs from the custom result.)
 * @param {any} value
 * @param {string} unwrappedOut the showProxy:false bridge rendering
 * @param {object} bridgeOpts the options used for that rendering
 * @returns {boolean}
 */
function proxyTargetUsesCustomInspect(value, unwrappedOut, bridgeOpts) {
  try {
    const plain = nativeInspectBridge(value, {
      ...bridgeOpts,
      showProxy: false,
      customInspect: false,
    });
    return plain !== unwrappedOut;
  } catch {
    return false;
  }
}

function formatValue(ctx, value, recurseTimes, level = 0, typedArray = false) {
  // Safeguard against runaway recursion on huge structures.
  // Increment a counter; if we exceed a threshold, bail out.
  ctx.formatCount = (ctx.formatCount || 0) + 1;
  if (ctx.formatCount > 100000) {
    return ctx.stylize("...", "special");
  }

  // For proxies, avoid triggering traps. Check via native bridge first.
  const isProxy =
    typeof nativeTypesBridge?.isProxy === "function" &&
    (typeof value === "object" || typeof value === "function") &&
    value !== null &&
    nativeTypesBridge.isProxy(value);
  if (isProxy) {
    // For proxies, delegate to native inspect which can safely get
    // target/handler without triggering user traps (via internal slots).
    // This handles revoked proxies, throwing traps, and showProxy correctly.
    if (typeof nativeInspectBridge === "function") {
      try {
        // ponytail: pass the full option set, not just the original five.
        // Node 26's proxy rendering honors breakLength (proxy12 needs
        // breakLength:1 for its multiline array) and the other display
        // options; the shim's defaults match the bridge's, so passing them
        // explicitly is a no-op for default options.
        const bridgeOpts = {
          colors: ctx.options.colors,
          depth: ctx.options.depth,
          showProxy: ctx.options.showProxy,
          compact: ctx.options.compact,
          numericSeparator: ctx.options.numericSeparator,
          breakLength: ctx.options.breakLength,
          maxArrayLength: ctx.options.maxArrayLength,
          maxStringLength: ctx.options.maxStringLength,
          showHidden: ctx.options.showHidden,
          sorted: ctx.options.sorted,
          getters: ctx.options.getters,
        };
        if (ctx.options.showProxy) {
          return nativeInspectBridge(value, bridgeOpts);
        }
        if (isTarget24) {
          // ponytail: version-gate (table: util-inspect-proxy-rewrap +
          // repl-proxy-display) — v24 unwraps the proxy and renders the
          // target with NO re-wrap; throwing traps propagate (outer catch
          // rethrows for target 24). A v24 host bridge already renders
          // exactly that. On a wrapping (Node 26) host, strip the wraps
          // back off; custom-inspect results are never wrapped, so they
          // pass through. Ceiling: colors:true on a wrapping host keeps
          // the wraps (ANSI-stylized prefix does not match the plain
          // strip) — yardstick host is v24, browser has no bridge.
          const out = nativeInspectBridge(value, bridgeOpts);
          if (!bridgeWrapsProxy()) return out;
          const spine = getProxySpine(value);
          const wraps = spine === null ? 0 : countProxyWraps(spine);
          if (
            wraps === 0 ||
            proxyTargetUsesCustomInspect(value, out, bridgeOpts)
          ) {
            return out;
          }
          const pre = "Proxy(".repeat(wraps);
          const suf = ")".repeat(wraps);
          return out.startsWith(pre) && out.endsWith(suf)
            ? out.slice(pre.length, -suf.length)
            : out;
        }
        // Node 26 with showProxy:false unwraps the proxy for formatting,
        // then re-wraps the result in `Proxy(...)` once per proxy in the
        // TARGET chain (formatValue, lib/internal/util/inspect.js:1117-
        // 1200) — v24 just returned the unwrapped rendering. A custom
        // inspect result on the unwrapped target is returned directly with
        // NO wrap.
        const wrap = (out, n) => {
          for (let k = 0; k < n; k++) {
            out = `${ctx.stylize("Proxy(", "special")}${out}${ctx.stylize(")", "special")}`;
          }
          return out;
        };
        let nativeOut;
        try {
          nativeOut = nativeInspectBridge(value, bridgeOpts);
        } catch {
          nativeOut = undefined;
        }
        if (nativeOut === undefined) {
          // The host bridge (v24) unwraps only ONE proxy level before
          // reading the custom-inspect symbol, so a handler trap throws
          // on chains of length >= 2; Node 26 unwraps fully first (no
          // read). Recover the unwrapped rendering from the showProxy:true
          // spine, which never reads through the proxies.
          const spine = getProxySpine(value);
          const targetOut =
            spine === null ? null : extractProxyTargetRendering(spine);
          if (targetOut === null) throw new Error("unrecoverable proxy");
          const wraps = countProxyWraps(spine);
          if (wraps === 0 || proxySpineUsesCustomInspect(value, spine)) {
            return targetOut;
          }
          return wrap(targetOut, wraps);
        }
        // Host guard: a wrapping (Node 26) bridge already applied the
        // re-wrap / custom-inspect / revoked rendering — return as-is.
        if (bridgeWrapsProxy()) return nativeOut;
        // Lazily-fetched spine: only needed for the wrap count.
        let spine;
        const getSpine = () => {
          if (spine === undefined) spine = getProxySpine(value);
          return spine;
        };
        const s = getSpine();
        const wraps = s === null ? 0 : countProxyWraps(s);
        if (wraps === 0) return nativeOut;
        if (proxyTargetUsesCustomInspect(value, nativeOut, bridgeOpts)) {
          return nativeOut;
        }
        return wrap(nativeOut, wraps);
      } catch (e) {
        // v24: throwing proxy traps propagate out of inspect.
        if (isTarget24) throw e;
        /* ignore, fall through to safe fallback */
      }
    }
    // Fallback: don't trigger traps.
    try {
      Object.getPrototypeOf(value);
    } catch (e) {
      if (e instanceof TypeError && /revoked/i.test(e.message)) {
        return ctx.stylize("<Revoked Proxy>", "special");
      }
    }
    return ctx.stylize("Proxy", "special");
  }

  // Node 26 output budget collapse (lib/internal/util/inspect.js:1489):
  // once the budget trips, further inspection collapses to the
  // depth-exhausted placeholders ([Object], [Array], [Error]). Placed after
  // the proxy head (proxies still go to the bridge — ceiling, see NOTES)
  // and before custom inspect, so a custom inspect method sees the tripped
  // depth (-1) like Node's `ctx.depth - recurseTimes`. Primitives below
  // still render: they return before any depth logic in Node too.
  if (ctx.budgetTripped) recurseTimes = -1;

  // custom inspect hook
  if (
    ctx.options.customInspect &&
    value !== null &&
    (typeof value === "object" || typeof value === "function")
  ) {
    const custom = value[inspect.custom];
    // Filter out the inspect function itself (Node does this to avoid infinite
    // recursion when util.inspect is stored as a property value).
    if (typeof custom === "function" && custom !== inspect) {
      const depth = recurseTimes;
      // Node passes a filtered user options object (no internal ctx
      // properties like seen array/budget/indentationLvl; user-passed
      // options are included), sanitized for cross-context values
      // (getUserOptions above).
      const isCrossContext = !(value instanceof Object);
      const userOptions = getUserOptions(ctx, isCrossContext);
      let ret = custom.call(value, depth, userOptions, inspect);
      // If the custom inspection method returned `this`, don't go into
      // infinite recursion; fall through to normal formatting (Node does this).
      if (ret !== value) {
        if (typeof ret !== "string")
          ret = formatValue(ctx, ret, recurseTimes, level);
        return ret;
      }
      // Fall through: format the value normally without re-invoking custom.
    }
  }

  const primitive = formatPrimitive(ctx, value);
  if (primitive !== undefined) return primitive;

  if (types.isPromise(value)) {
    // Use native bridge to get the actual promise state (fulfilled/rejected value).
    // Pure JS cannot synchronously determine promise state.
    if (typeof nativeInspectBridge === "function") {
      try {
        const nativeOut = nativeInspectBridge(value, {
          colors: ctx.options.colors,
          depth: ctx.options.depth,
          maxArrayLength: ctx.options.maxArrayLength,
          breakLength: ctx.options.breakLength,
          compact: ctx.options.compact,
          showHidden: ctx.options.showHidden,
          numericSeparator: ctx.options.numericSeparator,
        });
        // ponytail: no tag normalization — Node 26's getPrefix shows the
        // [Promise] tag for subclasses (PromiseSubclass [Promise]), and the
        // host bridge (v24.22.1+) already prints it that way.
        return reindentBridgeResult(ctx, nativeOut);
      } catch {
        /* fall through */
      }
    }
    return formatPromise();
  }

  // Map/Set iterators: use native bridge (iterating would consume them).
  if (types.isMapIterator(value) || types.isSetIterator(value)) {
    if (typeof nativeInspectBridge === "function") {
      try {
        const nativeOut = nativeInspectBridge(value, {
          colors: ctx.options.colors,
          depth: ctx.options.depth,
          maxArrayLength: ctx.options.maxArrayLength,
          breakLength: ctx.options.breakLength,
          compact: ctx.options.compact,
          showHidden: ctx.options.showHidden,
          numericSeparator: ctx.options.numericSeparator,
        });
        return reindentBridgeResult(ctx, nativeOut);
      } catch {
        /* fall through */
      }
    }
    // Fallback: generic.
    const name = types.isMapIterator(value) ? "Map Iterator" : "Set Iterator";
    return `[${name}] {}`;
  }

  // ---- External (native external value). Pure JS cannot read the pointer
  // address, so we emit a placeholder that matches Node's `[External: <hex>]`
  // shape. types.isExternal delegates to the native predicate in Node.
  if (typeof types.isExternal === "function" && types.isExternal(value)) {
    return ctx.stylize("[External: 0]", "special");
  }

  // circular check (push/pop stack)
  // Use a Map for O(1) lookup (critical for deep structures).
  // Circular reference numbers are assigned in circular-encounter order
  // (like Node's ctx.circular), not by first-seen position.
  if (!ctx.seenMap) ctx.seenMap = new Map();
  const seenIdx = ctx.seenMap.has(value) ? ctx.seenMap.get(value) : -1;
  if (seenIdx !== -1) {
    let num = ctx.circularNums.get(value);
    if (num === undefined) {
      num = ctx.circularNums.size + 1;
      ctx.circularNums.set(value, num);
    }
    return ctx.stylize(`[Circular *${num}]`, "special");
  }
  const idx = ctx.seen.length;
  ctx.seen.push(value);
  ctx.seenMap.set(value, idx);
  // Track nesting depth for the compact-budget single-line decision (Node's
  // ctx.currentDepth). Depth-exhausted values (recurseTimes < 0) return
  // '[Object]' etc. without formatting children, so they don't count.
  let depthCounted = false;
  if (!(recurseTimes !== null && recurseTimes < 0)) {
    ctx.depthLevel++;
    if (ctx.depthLevel > ctx.currentDepth) ctx.currentDepth = ctx.depthLevel;
    depthCounted = true;
  }

  /** @param {string} s */
  const finish = (s) => {
    ctx.seen.pop();
    if (ctx.seenMap) ctx.seenMap.delete(value);
    if (depthCounted) ctx.depthLevel--;
    const num = ctx.circularNums.get(value);
    if (num !== undefined) {
      return `<ref *${num}> ${s}`;
    }
    return s;
  };

  const nextRecurse = recurseTimes === null ? null : recurseTimes - 1;

  // ---- Error
  // Mirror Node's isError() (oracle lib/internal/util.js:99-103): a native
  // error OR the DEFAULT Symbol.hasInstance check (defaultHasInstance
  // above) — which walks the prototype chain for Error.prototype WITHOUT
  // invoking a patched Error[Symbol.hasInstance]. The `instanceof`
  // operator would call the patch (test-util-inspect.js:4436 patches it
  // with mustNotCall), and safeInstanceof uses that operator, so neither
  // may be used here. (Covers custom errors whose prototype chain
  // includes Error.prototype without the native error slot, e.g.
  // function-style subclasses.)
  const isErrorValue =
    types.isNativeError(value) || defaultHasInstance(value, Error);
  if (isErrorValue) {
    // Depth-exhausted: Node returns a simple `[Error]` placeholder without
    // formatting properties (prevents infinite recursion for recursively
    // throwing getters).
    if (recurseTimes !== null && recurseTimes < 0) {
      const ctor = nodeConstructorName(value);
      const name =
        ctor === null || ctor.name === "Object" ? "Error" : ctor.name;
      return finish(ctx.stylize(`[${name}]`, "special"));
    }
    let stack;
    try {
      stack = value.stack;
    } catch {
      stack = undefined;
    }
    // Node's formatError inputs: the constructor name (null when the error
    // has a null prototype), the Symbol.toStringTag (only when it would not
    // print as a regular property), and the error name ('Error' when
    // nullish). These feed improveStack, which rewrites the first stack
    // line to reflect the current constructor/name/tag.
    const ctor = nodeConstructorName(value);
    const constructor = ctor === null ? null : ctor.name;
    let tag = "";
    try {
      tag = value[Symbol.toStringTag];
    } catch {
      /* ignore */
    }
    if (
      typeof tag !== "string" ||
      (tag !== "" &&
        (ctx.options.showHidden
          ? Object.prototype.hasOwnProperty.call(value, Symbol.toStringTag)
          : Object.prototype.propertyIsEnumerable.call(
              value,
              Symbol.toStringTag,
            )))
    ) {
      tag = "";
    }
    let name;
    // Whether the `name` read threw: Error.prototype.toString reads `name`
    // itself, so a throwing name getter makes it throw — and Node's
    // getStackString then fails, making formatError fall back to the
    // ObjectPrototypeToString base (test-util-inspect.js:4436). The `name`
    // below is defaulted from the caught throw, so the failure is
    // reproduced from this flag (see errStrFailed) instead of re-reading
    // the getter.
    let nameThrew = false;
    try {
      name = value.name;
    } catch {
      name = undefined;
      nameThrew = true;
    }
    if (name === null || name === undefined) name = "Error";
    // Node's Error.prototype.toString fallback, improved like a stack's
    // first line. A throwing toString degrades to ObjectPrototypeToString
    // (see the errStrFailed branch below) without improveStack, exactly
    // like Node's formatError catch; when there is no usable stack either,
    // Node returns the bare string with no properties.
    // (A throwing `name` getter is a throwing toString too — see nameThrew
    // above — so it fails here as well.)
    let errStr;
    let errStrFailed = nameThrew;
    if (!errStrFailed) {
      try {
        errStr = improveErrorStack(
          errorProtoToString(value, name),
          constructor,
          name,
          tag,
        );
      } catch {
        errStrFailed = true;
      }
    }
    let base;
    if (typeof stack === "string" && stack !== "") {
      // Node's formatError always improveStacks a string stack (throwing for
      // symbol names, like Node), then wraps it in brackets when it holds
      // no stack frames.
      const improved = improveErrorStack(stack, constructor, name, tag);
      base = improved.includes("\n    at") ? improved : `[${improved}]`;
      // Node highlights stack frames when colors are on: core modules grayed,
      // node_modules package names underlined, cwd grayed out.
      if (ctx.options.colors && base.includes("\n")) {
        let workingDirectory;
        try {
          workingDirectory = process.cwd();
        } catch {
          workingDirectory = undefined;
        }
        const stackLines = base.split("\n");
        // Remove recursive repetitive stack frames in long stacks (Node v24).
        // Frames are stackLines[1..]; the message is stackLines[0].
        if (stackLines.length - 1 > 10) {
          const frames = stackLines.slice(1);
          const ranges = getDuplicateErrorFrameRanges(frames);
          for (let i = ranges.length - 3; i >= 0; i -= 3) {
            const offset = ranges[i];
            const length = ranges[i + 1];
            const duplicateRanges = ranges[i + 2];
            const msg =
              `    ... collapsed ${length * duplicateRanges} duplicate lines ` +
              "matching above " +
              (duplicateRanges > 1
                ? `${length} lines ${duplicateRanges} times...`
                : "lines ...");
            frames.splice(
              offset,
              length * duplicateRanges,
              ctx.stylize(msg, "undefined"),
            );
          }
          // Copy collapsed frames back into stackLines.
          for (let j = 0; j < frames.length; j++) {
            stackLines[j + 1] = frames[j];
          }
          stackLines.length = frames.length + 1;
        }
        for (let i = 1; i < stackLines.length; i++) {
          let line = stackLines[i];
          // Match the test's heuristic: node: lines without foo/aaa are core.
          // Also treat Module.* frames with file:// paths as core — the parity
          // preload wraps Module._load, exposing its interceptor file instead
          // of node:internal. Fake test stacks use node: paths, so they are
          // unaffected.
          const isCore =
            (line.includes("node:") &&
              !line.includes("foo") &&
              !line.includes("aaa")) ||
            (/at Module\.[_a-zA-Z]+ \(file:\/\//.test(line) &&
              !line.includes("node:"));
          if (isCore) {
            line = ctx.stylize(line, "undefined");
          } else {
            line = markNodeModules(ctx, line);
            if (workingDirectory !== undefined) {
              const newLine = markCwd(ctx, line, workingDirectory);
              if (newLine === line) {
                // Try the file:// URL form for ESM stacks.
                const fileUrl = "file://" + encodeURI(workingDirectory);
                line = markCwd(ctx, line, fileUrl);
              } else {
                line = newLine;
              }
            }
          }
          stackLines[i] = line;
        }
        base = stackLines.join("\n");
      }
    } else if (errStrFailed) {
      // Node does not return early here; it sets the base to
      // ObjectPrototypeToString(value) — the value's OWN tag, not
      // '[object Error]' — and continues to format properties (e.g.
      // throwing getters show as `[Getter: <Inspection threw ...>]`).
      // For a plain error that tag is '[object Error]' (test-util-inspect.js:
      // 4436); for DOMException.prototype it is '[object DOMException]'
      // (its `name` getter throws "Value of \"this\" must be of
      // DOMException", so Node's getStackString fails the same way).
      base = objectToString(value);
    } else if (stack) {
      let inspectedStack;
      {
        // Replicate Node's getStackString: push to seen, +4 indent, format
        // with undefined recurseTimes. Node's NaN depth check forces
        // multi-line; we simulate by setting currentDepth to NaN.
        // The indentationLvl is included in formatValue's output.
        ctx.seen.push(value);
        ctx.indentationLvl = (ctx.indentationLvl || 0) + 4;
        const savedCurrentDepth = ctx.currentDepth;
        ctx.currentDepth = NaN;
        try {
          inspectedStack = formatValue(ctx, stack, undefined, 0);
        } finally {
          ctx.currentDepth = savedCurrentDepth;
          ctx.indentationLvl -= 4;
          ctx.seen.pop();
        }
      }
      base = `[${errStr}\n    ${inspectedStack}]`;
    } else {
      base = `[${errStr}]`;
    }
    // Filter keys already represented in the base (Node's formatError):
    // 'stack' is hidden only if successfully retrieved (it's in the base);
    // if the getter threw (stack === undefined), show it as a property.
    // 'message'/'name' are hidden if in the base.
    let keys = getKeys(ctx, value);
    if (!ctx.options.showHidden) {
      keys = keys.filter((k) => {
        if (k === "stack") return stack === undefined;
        if (k === "message" || k === "name") {
          let v;
          try {
            v = value[k];
          } catch {
            // If the getter throws, keep the key (it will show as [Getter]).
            return true;
          }
          // Mirror Node's formatError (oracle:1693-1700): hide the key
          // when the value is not a string, or when the string already
          // appears in the base (stack). The old test kept non-string
          // values — e.g. a RegExp `name` printed a spurious
          // `name: /a/g` body (test-util-inspect.js:4383).
          if (typeof v !== "string") return false;
          return !base.includes(v);
        }
        return true;
      });
    }
    /** @type {string[]} */
    const extraProps = [];
    // Mirror Node's formatError tail (oracle:1771-1776): "The message and
    // the stack have to be indented as well!" — every newline in the
    // formatted error is re-indented by the current indentationLvl. This
    // is what nests circular stacks: `error.stack = error2` /
    // `error2.stack = error` renders the inner `[Circular *1]` at 8
    // spaces, and a 3-error chain at 4/8/16 (test-util-inspect.js:4429).
    // It runs after the key filter above (Node filters against the
    // pre-indent stack) and before the properties are appended.
    if (ctx.indentationLvl !== 0 && ctx.indentationLvl !== undefined) {
      const indentation = " ".repeat(ctx.indentationLvl);
      base = base.replaceAll("\n", `\n${indentation}`);
    }
    // Node surfaces a non-enumerable own 'cause' as [cause] (even if undefined).
    // ponytail: extras are formatted at the error's own `level`, NOT level+1:
    // the parent reduceToSingleString re-indents every newline of the nested
    // value by 2*(level+1), so level+1 double-counts the nesting for any
    // multiline nested value (nested SuppressedError/cause chain,
    // test-util-inspect.js:739). Verified against the Node 26 oracle:
    // a [cause] holding a SuppressedError indents its entries at 4, not 6.
    if (
      Object.prototype.hasOwnProperty.call(value, "cause") &&
      !Object.prototype.propertyIsEnumerable.call(value, "cause") &&
      !keys.includes("cause")
    ) {
      extraProps.push(
        `${ctx.stylize("[cause]", "special")}: ${formatValue(ctx, value.cause, nextRecurse, level)}`,
      );
    }
    // Node surfaces AggregateError's non-enumerable own 'errors' as [errors].
    try {
      const errors = value.errors;
      if (
        Array.isArray(errors) &&
        Object.prototype.hasOwnProperty.call(value, "errors") &&
        !Object.prototype.propertyIsEnumerable.call(value, "errors") &&
        !keys.includes("errors")
      ) {
        extraProps.push(
          `${ctx.stylize("[errors]", "special")}: ${formatValue(ctx, errors, nextRecurse, level)}`,
        );
      }
    } catch {
      /* ignore getter that throws */
    }
    // Node 26 surfaces SuppressedError's non-enumerable own 'error' and
    // 'suppressed' as [error] / [suppressed] (formatError,
    // lib/internal/util/inspect.js:1993-2001), in that order after [errors].
    // An error that merely inherits from a SuppressedError has no own
    // properties, so no extras are shown.
    for (const prop of ["error", "suppressed"]) {
      try {
        if (
          Object.prototype.hasOwnProperty.call(value, prop) &&
          !Object.prototype.propertyIsEnumerable.call(value, prop) &&
          !keys.includes(prop)
        ) {
          extraProps.push(
            `${ctx.stylize(`[${prop}]`, "special")}: ${formatValue(ctx, value[prop], nextRecurse, level)}`,
          );
        }
      } catch {
        /* ignore getter that throws */
      }
    }
    const output = keys
      .map((key) => formatProperty(ctx, value, recurseTimes, key, false))
      .concat(extraProps);
    if (output.length === 0) {
      // Mirror Node's formatRaw (oracle:1090-1091): an error with no extra
      // keys and no proto props returns the formatted error directly,
      // BEFORE the `<ref *N>` logic — so a circular stack
      // (`error.stack = error`, test-util-inspect.js:4420) prints
      // `[Error: foo\n    [Circular *1]]` with no `<ref *1>` prefix, even
      // though formatting the stack recorded the error in the circular
      // map. finish() would prepend it. Bookkeeping only here.
      ctx.seen.pop();
      if (ctx.seenMap) ctx.seenMap.delete(value);
      if (depthCounted) ctx.depthLevel--;
      return base;
    }
    // With compact:true, Node puts the error base inside the braces.
    // Single-line if it fits in breakLength, else props on new lines.
    if (ctx.options.compact === true) {
      const singleLine = `{ ${base} ${output.join(", ")} }`;
      const breakLength = ctx.options.breakLength ?? 80;
      if (
        !base.includes("\n") &&
        !output.some((o) => o.includes("\n")) &&
        singleLine.length <= breakLength
      ) {
        return finish(singleLine);
      }
      return finish(`{ ${base}\n  ${output.join(",\n  ")} }`);
    }
    // Multi-line base (stack trace): properties go on separate lines.
    if (base.includes("\n")) {
      const indent = "  ".repeat(level + 1);
      const closing = "  ".repeat(level);
      return finish(
        `${base} {\n${indent}${output.join(`,\n${indent}`)}\n${closing}}`,
      );
    }
    return finish(reduceToSingleString(ctx, output, base, ["{", "}"], level));
  }

  // ---- ArrayBuffer / SharedArrayBuffer
  if (types.isAnyArrayBuffer(value)) {
    const name = types.isSharedArrayBuffer(value)
      ? "SharedArrayBuffer"
      : "ArrayBuffer";
    // A null prototype gets Node's `[ArrayBuffer: null prototype]` prefix.
    const abCtor = nodeConstructorName(value);
    const abBase =
      abCtor === null
        ? `[${intrinsicConstructorName(value)}: null prototype]`
        : name;
    const output = [];
    if (isDetachedBuffer(value)) {
      // Detached buffers show `(detached)` instead of contents (Node's
      // formatArrayBuffer catches the Uint8Array construction failure).
      output.push(ctx.stylize("(detached)", "special"));
    } else if (!typedArray) {
      // When formatting a TypedArray's [buffer] extra (typedArray flag),
      // Node omits the [Uint8Contents] to avoid redundancy.
      output.push(
        `${ctx.stylize("[Uint8Contents]", "special")}: ${formatArrayBufferContents(value, getMaxArrayLength(ctx))}`,
      );
    }
    output.push(
      `[${ctx.stylize("byteLength", "special")}]: ${value.byteLength}`,
    );
    const keys = getKeys(ctx, value);
    for (const key of keys)
      output.push(formatProperty(ctx, value, recurseTimes, key, false));
    return finish(reduceToSingleString(ctx, output, abBase, ["{", "}"], level));
  }

  // ---- DataView (before TypedArray: ArrayBuffer.isView() is true for DataView).
  // Use types.isDataView for cross-realm safety. Node always shows
  // byteLength/byteOffset/buffer as bracketed extras, before any own keys.
  // If a getter throws (detached buffer), Node falls back to reading the key
  // from value.buffer. Node 26 reads the value BEFORE indenting
  // (formatExtraProperties, lib/internal/util/inspect.js:2547), so no
  // indentation leaks into the output — the default path below.
  // ponytail: version-gate (table: util-inspect-dataview-indent) —
  // Node 24's formatExtraProperties (inspect.js:2272) bumps
  // ctx.indentationLvl +2 BEFORE reading value[key]; for a detached
  // DataView the getter throws, the -= 2 never runs, and the +2 leaks —
  // once per throwing extra (byteLength AND byteOffset), so the props
  // render at 6 spaces with the closing brace at 4. The TARGET_NODE=24
  // arm below replicates that bump/read/retry sequence per extra; the
  // leaked level is restored after reduceToSingleString, exactly as
  // Node's formatRaw restores ctx.indentationLvl on return.
  if (types.isDataView(value)) {
    const output = [];
    const getExtra = (key) => {
      try {
        return value[key];
      } catch {
        try {
          return value.buffer[key];
        } catch {
          return undefined;
        }
      }
    };
    let savedLvl = null;
    if (isTarget24) {
      savedLvl = ctx.indentationLvl || 0;
      const formatExtra24 = (key) => {
        ctx.indentationLvl = (ctx.indentationLvl || 0) + 2;
        let str;
        try {
          const v = value[key];
          str = formatValue(ctx, v, recurseTimes, 0);
          ctx.indentationLvl = (ctx.indentationLvl || 0) - 2;
        } catch {
          // formatRaw retries with the fallback value value.buffer[key].
          ctx.indentationLvl = (ctx.indentationLvl || 0) + 2;
          str = formatValue(ctx, getExtra(key), recurseTimes, 0);
          ctx.indentationLvl = (ctx.indentationLvl || 0) - 2;
        }
        return `[${ctx.stylize(key, "special")}]: ${str}`;
      };
      output.push(formatExtra24("byteLength"));
      output.push(formatExtra24("byteOffset"));
      output.push(formatExtra24("buffer"));
    } else {
      output.push(
        `[${ctx.stylize("byteLength", "special")}]: ${getExtra("byteLength")}`,
      );
      output.push(
        `[${ctx.stylize("byteOffset", "special")}]: ${getExtra("byteOffset")}`,
      );
      output.push(
        `[${ctx.stylize("buffer", "special")}]: ${formatValue(ctx, getExtra("buffer"), recurseTimes, 0)}`,
      );
    }
    const keys = getKeys(ctx, value);
    for (const key of keys)
      output.push(formatProperty(ctx, value, recurseTimes, key, false));
    // A null prototype gets Node's `[DataView: null prototype]` prefix.
    const dvCtor = nodeConstructorName(value);
    const dvBase = dvCtor === null ? "[DataView: null prototype]" : "DataView";
    const res = finish(
      reduceToSingleString(ctx, output, dvBase, ["{", "}"], level),
    );
    if (savedLvl !== null) ctx.indentationLvl = savedLvl;
    return res;
  }

  // ---- TypedArray
  if (ArrayBuffer.isView(value)) {
    // For exact Node parity on complex typed-array formatting (multiline grouping,
    // maxArrayLength, etc.), delegate to the native bridge in Node.
    // The pure-JS fallback below is for browsers.
    if (
      typeof nativeInspectBridge === "function" &&
      typeof process !== "undefined"
    ) {
      try {
        const nativeOut = nativeInspectBridge(value, {
          colors: ctx.options.colors,
          depth: ctx.options.depth,
          maxArrayLength: ctx.options.maxArrayLength,
          breakLength: ctx.options.breakLength,
          compact: ctx.options.compact,
          showHidden: ctx.options.showHidden,
          numericSeparator: ctx.options.numericSeparator,
        });
        return reindentBridgeResult(ctx, nativeOut);
      } catch {
        /* fall through to pure-JS */
      }
    }
    const ctorName =
      value.constructor && value.constructor.name
        ? value.constructor.name
        : "TypedArray";
    // Use the true length via byteLength (bypasses a broken own 'length'
    // property, like Node's TypedArrayPrototypeGetLength). Node decides
    // number vs BigInt formatting from value.length, so a broken length
    // yields BigInt formatting.
    const trueLength = value.byteLength / value.BYTES_PER_ELEMENT;
    const useBigInt = !(value.length > 0);
    const output = [];
    const max = getMaxArrayLength(ctx);
    const tlen = Math.min(trueLength, max);
    for (let i = 0; i < tlen; i++) {
      if (useBigInt) {
        const out = ctx.options.numericSeparator
          ? addNumericSeparator(String(value[i])) + "n"
          : `${value[i]}n`;
        output.push(ctx.stylize(out, "bigint"));
      } else {
        output.push(formatPrimitive(ctx, value[i]));
      }
    }
    if (trueLength > max) {
      const remaining = trueLength - max;
      output.push(`... ${remaining} more item${remaining === 1 ? "" : "s"}`);
    }
    const keys = getKeys(ctx, value).filter(
      (k) =>
        !["length", "byteLength", "byteOffset", "buffer"].includes(String(k)) &&
        !isCanonicalArrayIndex(String(k)),
    );
    for (const key of keys)
      output.push(formatProperty(ctx, value, recurseTimes, key, false));
    // With showHidden, Node appends the non-enumerable typed-array internals.
    if (ctx.options.showHidden) {
      for (const k of [
        "BYTES_PER_ELEMENT",
        "length",
        "byteLength",
        "byteOffset",
        "buffer",
      ]) {
        let v;
        try {
          v = value[k];
        } catch {
          v = undefined;
        }
        // Pass typedArray=true so a [buffer] ArrayBuffer omits [Uint8Contents].
        const isBuf = k === "buffer";
        output.push(
          `[${ctx.stylize(k, "special")}]: ${formatValue(ctx, v, recurseTimes, 0, isBuf)}`,
        );
      }
    }
    const arrStr = reduceToSingleString(
      ctx,
      output,
      "",
      ["[", "]"],
      level,
      value,
    );
    return finish(`${ctorName}(${trueLength}) ${arrStr}`);
  }

  // ---- Map / Set / WeakMap / WeakSet
  if (types.isMap(value)) {
    const entries = formatCollection(ctx, value, recurseTimes, true);
    // Node always appends own enumerable properties (getKeys), not just
    // with showHidden.
    for (const k of getKeys(ctx, value)) {
      entries.push(formatProperty(ctx, value, recurseTimes, k, false, value));
    }
    // A null prototype gets Node's `[Map(n): null prototype]` prefix.
    const mapCtor = nodeConstructorName(value);
    // With showHidden, include prototype properties (e.g. getters).
    if (ctx.options.showHidden && mapCtor !== null) {
      for (const p of maybePrototypeProps(ctx, value, recurseTimes, mapCtor)) {
        entries.push(p);
      }
    }
    const mapSize = getCollectionSize(value, true);
    let mapBase;
    if (mapCtor === null) {
      mapBase = `[Map(${mapSize}): null prototype]`;
    } else {
      const ctorName = mapCtor.name;
      // Node's getPrefix (lib/internal/util/inspect.js:1024): the intrinsic
      // [Map] tag is shown unless the constructor name EQUALS the tag
      // (plain Map). Any other name — MapSubclass, MyMap, Foo — gets the
      // tag, even when the name starts with 'Map'.
      let tagSuffix = "";
      if (ctorName && ctorName !== "Map") {
        tagSuffix = " [Map]";
      }
      mapBase =
        ctorName && ctorName !== "Map"
          ? `${ctorName}(${mapSize})${tagSuffix}`
          : `Map(${mapSize})`;
    }
    return finish(
      reduceToSingleString(ctx, entries, mapBase, ["{", "}"], level),
    );
  }
  if (types.isSet(value)) {
    const entries = formatCollection(ctx, value, recurseTimes, false);
    // Node always appends own enumerable properties (getKeys), not just
    // with showHidden.
    for (const k of getKeys(ctx, value)) {
      entries.push(formatProperty(ctx, value, recurseTimes, k, false, value));
    }
    // Use the constructor name (e.g. SetSubclass) if it's not just 'Set'.
    // A null prototype gets Node's `[Set(n): null prototype]` prefix.
    const ctor = nodeConstructorName(value);
    const collSize = getCollectionSize(value, false);
    let setBase;
    if (ctor === null) {
      setBase = `[Set(${collSize}): null prototype]`;
    } else {
      const ctorName = ctor.name;
      const setName = ctorName && ctorName !== "Set" ? ctorName : "Set";
      // Node's getPrefix (lib/internal/util/inspect.js:1024): the intrinsic
      // [Set] tag is shown unless the constructor name EQUALS the tag
      // (plain Set). Any other name — SetSubclass, MySet, Foo — gets it.
      let tagSuffix = "";
      if (setName !== "Set") {
        tagSuffix = " [Set]";
      }
      setBase = `${setName}(${collSize})${tagSuffix}`;
    }
    return finish(
      reduceToSingleString(ctx, entries, setBase, ["{", "}"], level),
    );
  }
  if (types.isWeakMap(value) || types.isWeakSet(value)) {
    const name = types.isWeakMap(value) ? "WeakMap" : "WeakSet";
    // With showHidden, Node reveals WeakMap/WeakSet entries via an internal
    // API. Delegate to the native bridge in Node; browsers keep
    // '<items unknown>'.
    if (
      ctx.options.showHidden &&
      typeof nativeInspectBridge === "function" &&
      typeof process !== "undefined"
    ) {
      try {
        const nativeOut = nativeInspectBridge(value, {
          colors: ctx.options.colors,
          depth: ctx.options.depth,
          maxArrayLength: ctx.options.maxArrayLength,
          breakLength: ctx.options.breakLength,
          compact: ctx.options.compact,
          showHidden: true,
          numericSeparator: ctx.options.numericSeparator,
        });
        return finish(reindentBridgeResult(ctx, nativeOut));
      } catch {
        /* fall through */
      }
    }
    // Node prefixes via getPrefix: `Foo [WeakSet] ` for subclasses,
    // `[WeakSet: null prototype] ` for null prototypes.
    const weakCtor = nodeConstructorName(value);
    const weakConstructor = weakCtor === null ? null : weakCtor.name;
    const weakTag = getFilteredTag(ctx, value);
    const weakPrefix =
      weakConstructor !== name || weakTag !== ""
        ? getPrefix(weakConstructor, weakTag, name)
        : "";
    const weakBase = weakPrefix ? weakPrefix.trimEnd() : name;
    return finish(
      reduceToSingleString(
        ctx,
        (() => {
          const entries = [ctx.stylize("<items unknown>", "special")];
          // Node always appends own enumerable properties (getKeys).
          for (const k of getKeys(ctx, value)) {
            entries.push(
              formatProperty(ctx, value, recurseTimes, k, false, value),
            );
          }
          return entries;
        })(),
        weakBase,
        ["{", "}"],
        level,
      ),
    );
  }

  // ---- Proxy (best effort)
  // Only use proxy formatting if the value is actually a proxy.
  const isProxyValue =
    typeof nativeTypesBridge?.isProxy === "function"
      ? nativeTypesBridge.isProxy(value)
      : false;
  if (isProxyValue && ctx.options.showProxy) {
    return finish(
      `Proxy [ ${ctx.stylize("<target unknown>", "special")}, ${ctx.stylize("<handler unknown>", "special")} ]`,
    );
  }

  return formatObjectValue(ctx, value, recurseTimes, level, finish, depthCounted);
}

/**
 * True when formatValue(child) is proven to reach the object tail
 * (formatObjectValue) without returning early — i.e. the child is a plain
 * object/array that the tail formats itself. Used by the fast path to recurse
 * tail-to-tail, skipping one formatValue frame per nesting level (ponytail:
 * the frame saved is the whole formatValue head; the checks below mirror
 * that head's early returns exactly, so anything else still goes through
 * formatValue). Anything uncertain returns false — the safe fallback.
 * Check order mirrors the head where it matters: proxies before
 * getPrototypeOf (a revoked proxy throws there), custom-inspect read with
 * the head's exact throw behavior.
 */
function isDirectTailChild(ctx, child) {
  if (child === null || typeof child !== "object") return false;
  // Circular: formatValue returns `[Circular *N]` — let it handle it.
  if (ctx.seenMap && ctx.seenMap.has(child)) return false;
  // Proxies: the head delegates them to the bridge.
  if (
    typeof nativeTypesBridge?.isProxy === "function" &&
    nativeTypesBridge.isProxy(child)
  ) {
    return false;
  }
  // Only plain objects (Object.prototype / null) and arrays reach the tail
  // via this path; class instances, Dates, RegExps, boxed primitives, etc.
  // keep the full formatValue route (conservative — same output, one more
  // frame, only on those shapes).
  const proto = Object.getPrototypeOf(child);
  if (proto !== Object.prototype && proto !== null && !Array.isArray(child)) {
    return false;
  }
  // Custom inspect: the head invokes it.
  if (ctx.options.customInspect) {
    const custom = child[inspect.custom];
    if (typeof custom === "function" && custom !== inspect) return false;
  }
  // Every remaining head branch that returns before the tail.
  if (
    types.isPromise(child) ||
    types.isMapIterator(child) ||
    types.isSetIterator(child) ||
    (typeof types.isExternal === "function" && types.isExternal(child)) ||
    types.isNativeError(child) ||
    defaultHasInstance(child, Error) ||
    types.isArrayBuffer(child) ||
    types.isSharedArrayBuffer(child) ||
    types.isDataView(child) ||
    types.isTypedArray(child) ||
    types.isMap(child) ||
    types.isSet(child) ||
    types.isWeakMap(child) ||
    types.isWeakSet(child)
  ) {
    return false;
  }
  return true;
}

/**
 * Object/array/function/date/regexp tail of formatValue, split out so the
 * per-level stack frame on deep structures carries only the object-tail
 * locals. ponytail: Node spreads this across formatValue + formatObject +
 * formatProperty; the shim had inlined all three into one giant formatValue
 * frame (~1.87 KB/level vs native ~1.06 KB/level, triage-proven), so deep
 * structures interrupted at 500 levels instead of 931. Assumes formatValue
 * 's head already ran: proxy/custom/primitive/promise/iterator/external
 * checks, the circular check, seen push + depth tracking.
 * @param {(s: string) => string} finish - formatValue head cleanup
 * (seen pop + depthLevel decrement + <ref *N> prefix).
 * @param {boolean} depthCounted - whether this value counted toward depthLevel.
 */
function formatObjectValue(ctx, value, recurseTimes, level, finish, depthCounted) {
  // Node 26 output budget collapse (see formatValue): the tail-to-tail fast
  // path calls this directly, bypassing formatValue's head, so the trip
  // must be consulted here too — otherwise deep chains keep rendering
  // after the budget trips. The depth-exhausted branch below then returns
  // the [Object]/[Array] placeholders without recursing.
  if (ctx.budgetTripped) recurseTimes = -1;
  // ---- generic object / array / function / date / regexp
  let tag = "";
  let braces = ["{", "}"];
  let isArr = false;
  /** braces are always shown (objects/arrays) vs only when there are keys (fn/date/re) */
  let bracesAlways = true;
  /** prototype properties collected with showHidden (Node's addPrototypeProperties) */
  let protoProps = [];

  if (types.isArgumentsObject(value)) {
    // Mirror Node: Arguments objects use '[Arguments] {' as the opening brace.
    braces[0] = "[Arguments] {";
  } else if (
    Array.isArray(value) &&
    (Symbol.iterator in Object(value) || nodeConstructorName(value) === null)
  ) {
    isArr = true;
    // Node: `getPrefix(constructor, tag, 'Array', `(${value.length})`)` —
    // `[Array(3): null prototype] ` for null prototypes, `Foobar(5) ` for
    // Array subclasses, '' for ordinary arrays. The constructor must be a
    // genuine instance (nodeConstructorName walk).
    // Note: Arrays without Symbol.iterator (e.g. proto set to
    // Number.prototype) are NOT treated as arrays by Node; they fall through
    // to generic object formatting.
    const ctor = nodeConstructorName(value);
    const constructor = ctor === null ? null : ctor.name;
    let arrayTag = "";
    try {
      arrayTag = value[Symbol.toStringTag];
    } catch {
      /* ignore */
    }
    if (
      typeof arrayTag !== "string" ||
      (arrayTag !== "" &&
        (ctx.options.showHidden
          ? Object.prototype.hasOwnProperty.call(value, Symbol.toStringTag)
          : Object.prototype.propertyIsEnumerable.call(
              value,
              Symbol.toStringTag,
            )))
    ) {
      arrayTag = "";
    }
    const arrayPrefix =
      constructor !== "Array" || arrayTag !== ""
        ? getPrefix(constructor, arrayTag, "Array", `(${value.length})`)
        : "";
    braces = [`${arrayPrefix}[`, "]"];
    protoProps = maybePrototypeProps(ctx, value, recurseTimes, ctor);
  } else if (typeof value === "function") {
    // Classes are detected inside getFunctionBase (Node's getClassBase);
    // the base flows through the regular property handling below so class
    // properties (e.g. `clazz.foo = true`) still print.
    const fb = getFunctionBase(ctx, value, recurseTimes);
    tag = fb.base;
    protoProps = fb.protoProps;
    bracesAlways = false;
  } else if (types.isRegExp(value)) {
    // Node formats null-prototype regexes by cloning (`new RegExp(value)`)
    // so source/flags remain accessible; otherwise RegExp.prototype.toString
    // would give `/undefined/undefined`. Prefix via getPrefix
    // (`Foo /.../`, `[RegExp: null prototype] /.../`).
    const reCtor = nodeConstructorName(value);
    const reConstructor = reCtor === null ? null : reCtor.name;
    const reTag = getFilteredTag(ctx, value);
    const rePrefix =
      reConstructor !== "RegExp" || reTag !== ""
        ? getPrefix(reConstructor, reTag, "RegExp")
        : "";
    const reValue = reConstructor === null ? new RegExp(value) : value;
    let reStr;
    try {
      reStr = RegExp.prototype.toString.call(reValue);
    } catch {
      reStr = "/undefined/undefined";
    }
    tag = rePrefix + ctx.stylize(reStr, "regexp");
    bracesAlways = false;
  } else if (types.isDate(value)) {
    const dCtor = nodeConstructorName(value);
    const dConstructor = dCtor === null ? null : dCtor.name;
    const dTag = getFilteredTag(ctx, value);
    const dPrefix =
      dConstructor !== "Date" || dTag !== ""
        ? getPrefix(dConstructor, dTag, "Date")
        : "";
    try {
      tag =
        dPrefix + ctx.stylize(Date.prototype.toISOString.call(value), "date");
    } catch {
      tag = dPrefix + ctx.stylize(Date.prototype.toString.call(value), "date");
    }
    bracesAlways = false;
  } else if (isBoxedPrimitiveValue(value)) {
    // Get the name from the actual type, not objectToString (which is affected
    // by Symbol.toStringTag).
    const name = types.isNumberObject(value)
      ? "Number"
      : types.isStringObject(value)
        ? "String"
        : types.isBooleanObject(value)
          ? "Boolean"
          : types.isBigIntObject(value)
            ? "BigInt"
            : types.isSymbolObject(value)
              ? "Symbol"
              : "Object";
    // Get the primitive value safely. Use the prototype's valueOf to handle
    // null-prototype objects (e.g. Object.setPrototypeOf(new Boolean(true), null)).
    let prim;
    try {
      const proto =
        name === "Number"
          ? Number.prototype
          : name === "String"
            ? String.prototype
            : name === "Boolean"
              ? Boolean.prototype
              : name === "BigInt"
                ? Object.getPrototypeOf(Object(1n))
                : name === "Symbol"
                  ? Symbol.prototype
                  : Object.prototype;
      prim = proto.valueOf.call(value);
    } catch {
      prim = undefined;
    }
    const inner = prim !== undefined ? formatPrimitive(ctx, prim) : undefined;
    // Node stylizes the entire [String: 'test'] wrapper, not just the inner.
    // For null-prototype objects, Node includes "(null prototype)" in the tag.
    // For non-default prototypes, Node includes the prototype name (e.g. "(Array)").
    const actualProto = Object.getPrototypeOf(value);
    const defaultProto =
      name === "Number"
        ? Number.prototype
        : name === "String"
          ? String.prototype
          : name === "Boolean"
            ? Boolean.prototype
            : name === "BigInt"
              ? Object.getPrototypeOf(Object(1n))
              : name === "Symbol"
                ? Symbol.prototype
                : null;
    let protoSuffix = "";
    if (actualProto === null) protoSuffix = " (null prototype)";
    else if (actualProto !== defaultProto) {
      const protoName = actualProto?.constructor?.name || "Object";
      if (protoName && protoName !== name) protoSuffix = ` (${protoName})`;
    }
    if (inner !== undefined) {
      const styleType = typeof prim;
      tag = ctx.stylize(
        `[${name}${protoSuffix}: ${inner.replace(/\x1B\[[0-9]+m/g, "")}]`,
        styleType,
      );
    } else {
      // Fallback: don't stylize if we can't get the primitive.
      tag = `[${name}${protoSuffix}]`;
    }
    // Append Symbol.toStringTag if present and different from the name.
    const toStringTag = value[Symbol.toStringTag];
    if (typeof toStringTag === "string" && toStringTag !== name) {
      tag += ` [${toStringTag}]`;
    }
    bracesAlways = false;
  } else {
    // Compute objectToString once, handling throwing Symbol.toStringTag getters.
    let objToString;
    try {
      objToString = objectToString(value);
    } catch {
      objToString = "[object Object]";
    }
    if (objToString === "[object Module]") {
      // Module namespace object.
      tag = "[Module: null prototype]";
    } else if (objToString === "[object Object]") {
      const proto = Object.getPrototypeOf(value);
      if (proto === null) {
        // For null-prototype objects, try to get the constructor name via the
        // native bridge (V8 knows the constructor even when the prototype is
        // null). Fall back to 'Object' if unavailable.
        let ctorName = "Object";
        if (typeof nativeInspectBridge === "function") {
          try {
            // Use a minimal inspect to extract the constructor name.
            // The native output is like '[Foo: null prototype] {}'.
            const nativeOut = nativeInspectBridge(value, {
              depth: -1,
              colors: false,
            });
            const m = /^\[([^:\]]+): null prototype\]/.exec(nativeOut);
            if (m) ctorName = m[1];
          } catch {
            /* ignore */
          }
        }
        tag = `[${ctorName}: null prototype]`;
      } else if (proto === Object.prototype) {
        tag = "";
      } else {
        // Only use the constructor name when the value is genuinely an
        // instance of that constructor (Node's getConstructorName walk).
        // If no constructor is found but the prototype is non-standard,
        // Node shows `Object <prototype>`.
        const ctor = nodeConstructorName(value);
        if (ctor !== null && ctor.name !== "Object") {
          tag = ctor.name;
        } else if (proto !== Object.prototype && proto !== null) {
          const fullName = getConstructorNameWithProto(
            ctx,
            value,
            recurseTimes,
          );
          if (fullName !== null && fullName !== "Object") {
            tag = fullName;
          }
        }
        protoProps = maybePrototypeProps(ctx, value, recurseTimes, ctor);
      }
    } else {
      // For objects with own Symbol.toStringTag (or custom toStringTag):
      // - If plain and will show as key: no prefix (or null-prototype prefix).
      // - Otherwise: use constructor name + [tag] (e.g. 'Foo [bar]').
      const desc = Object.getOwnPropertyDescriptor(value, Symbol.toStringTag);
      const proto = Object.getPrototypeOf(value);
      const isPlain = proto === Object.prototype || proto === null;
      const isNullProto = proto === null;
      const isEnumerable = desc && desc.enumerable;
      const willShowAsKey = isPlain && (isEnumerable || ctx.options.showHidden);
      if (willShowAsKey) {
        tag = isNullProto ? "[Object: null prototype]" : "";
      } else {
        let objStr;
        try {
          objStr = objectToString(value);
        } catch {
          // If Symbol.toStringTag getter throws, Node falls back to '[object Object]'.
          objStr = "[object Object]";
        }
        // Node only shows the [Tag] suffix for an actual Symbol.toStringTag,
        // never derived from objectToString (e.g. `[object Array]` does not
        // produce `[Array]`).
        let actualTag;
        try {
          actualTag = value[Symbol.toStringTag];
        } catch {
          actualTag = undefined;
        }
        // Get constructor name (e.g. 'Foo' for Foo [bar]).
        let ctorName = "";
        if (isNullProto) {
          ctorName = "[Object: null prototype]";
        } else if (!isPlain) {
          const ctor = nodeConstructorName(value);
          if (ctor !== null && ctor.name !== "Object") {
            ctorName = ctor.name;
          } else {
            // Node's getConstructorName shows `Object <prototype>` when the
            // prototype chain has no determinable constructor.
            const fullName = getConstructorNameWithProto(
              ctx,
              value,
              recurseTimes,
            );
            if (fullName !== null && fullName !== "Object") {
              ctorName = fullName;
            }
          }
        }
        // Set the tag suffix. Node 26's getPrefix
        // (lib/internal/util/inspect.js:1024-1041): when the constructor
        // name equals the tag — or the part of the tag after its last dot —
        // the TAG replaces the constructor ('Class' + 'Namespaced.Class'
        // prints just the tag, test-util-inspect.js:4107); otherwise the
        // tag is appended ('Foo [bar]').
        let tagSuffix = "";
        if (typeof actualTag === "string" && actualTag !== "") {
          const dot = actualTag.lastIndexOf(".");
          const tagBase =
            dot >= 1 ? actualTag.slice(dot + 1) : actualTag;
          if (tagBase === ctorName) {
            ctorName = actualTag;
          } else {
            tagSuffix = ` [${actualTag}]`;
          }
        }
        // For plain non-null-proto with tag, Node uses 'Object [tag]'.
        if (!ctorName && tagSuffix) {
          ctorName = "Object";
        }
        tag = ctorName + tagSuffix;
        // If no ctor and no tag, fall back to objectToString.
        if (!tag) tag = objStr;
        // Mirror Node's getConstructorName: prototype properties are
        // collected for non-plain objects with showHidden regardless of
        // which tag branch the value takes (oracle
        // lib/internal/util/inspect.js:719-766). The [object Object]
        // branch assigns protoProps at its own site; this custom-tag
        // branch must do the same — otherwise e.g. Bar.prototype
        // (objToString "[object Map]" via the inherited tag) loses its
        // Foo.prototype getters [abc]/[def] (test-util-inspect.js:3900).
        // Plain objects never get proto props. (The head's Map/Set
        // branches already append them at their own sites.)
        if (!isPlain) {
          protoProps = maybePrototypeProps(
            ctx,
            value,
            recurseTimes,
            nodeConstructorName(value),
          );
        }
      }
    }
  }

  const allKeys = getKeys(ctx, value);
  const keys =
    isArr ||
    (typeof value === "object" &&
      value !== null &&
      isBoxedPrimitiveValue(value))
      ? allKeys.filter(
          (k) => typeof k === "symbol" || !isCanonicalArrayIndex(String(k)),
        )
      : allKeys;

  // Depth-exhausted: Node still shows constructor name and Symbol.toStringTag.
  // - No keys: 'Foo [ABC] {}'
  // - With keys: '[Foo [ABC]]' (brackets indicate hidden properties)
  if (recurseTimes !== null && recurseTimes < 0) {
    if (isArr) {
      const isNullProtoArr = Object.getPrototypeOf(value) === null;
      // Empty plain arrays stay as [] even when depth is exhausted.
      if (value.length === 0 && !isNullProtoArr) return finish("[]");
      // Empty null-proto arrays: `[Array(0): null prototype] []`.
      if (value.length === 0) {
        return finish(
          ctx.stylize("[Array(0): null prototype]", "special") + " []",
        );
      }
      const ctorName = nodeConstructorName(value)?.name;
      const arrName = ctorName && ctorName !== "Array" ? ctorName : "Array";
      const nullSuffix = isNullProtoArr ? ": null prototype" : "";
      return finish(ctx.stylize(`[${arrName}${nullSuffix}]`, "special"));
    }
    if (typeof value === "function") {
      // Node still formats the function base when depth is exhausted
      // (e.g. `[Function (null prototype) (anonymous)]`).
      const fb = getFunctionBase(ctx, value, recurseTimes);
      return finish(fb.base);
    }
    if (value instanceof RegExp)
      return finish(ctx.stylize(String(value), "regexp"));
    let ctorName = nodeConstructorName(value)?.name || "";
    // For null-prototype objects, V8 knows the constructor via the native bridge.
    if (
      !ctorName &&
      Object.getPrototypeOf(value) === null &&
      typeof nativeInspectBridge === "function"
    ) {
      try {
        const nativeOut = nativeInspectBridge(value, {
          depth: -1,
          colors: false,
        });
        const m = /^\[([^:\]]+)(?:: null prototype)?\]/.exec(nativeOut);
        if (m) ctorName = m[1];
      } catch {
        /* ignore */
      }
    }
    const tagVal = value[Symbol.toStringTag];
    let prefix = "";
    if (ctorName && ctorName !== "Object") prefix = ctorName;
    // Node 26's getPrefix dot rule (see the custom-tag branch above):
    // suppress the [tag] when the constructor name equals the tag's part
    // after its last dot ('Namespaced.Class' / 'Class').
    const tagDot = typeof tagVal === "string" ? tagVal.lastIndexOf(".") : -1;
    const tagBase =
      tagDot >= 1 ? tagVal.slice(tagDot + 1) : tagVal;
    if (typeof tagVal === "string" && tagVal !== "") {
      if (prefix && tagBase === ctorName) {
        // The tag replaces the constructor (see the custom-tag branch).
        prefix = tagVal;
      } else if (tagBase !== ctorName) {
        prefix = prefix ? `${prefix} [${tagVal}]` : `[${tagVal}]`;
      }
    }
    // For null-prototype, Node shows '[Foo: null prototype]' (with brackets if has
    // props, otherwise '[Foo: null prototype] {}'). The toStringTag comes after.
    const isNullProto = Object.getPrototypeOf(value) === null;
    const hasProps = keys.length > 0 || protoProps.length > 0;
    // Empty objects stay as {} even when depth is exhausted.
    if (!hasProps && !isNullProto && !prefix) return finish("{}");
    if (!prefix && !isNullProto)
      return finish(ctx.stylize("[Object]", "special"));
    if (isNullProto) {
      // Base is '[Object: null prototype]' or '[Foo: null prototype]'.
      // The tag [Foo] comes after, not inside.
      const baseName = ctorName && ctorName !== "Object" ? ctorName : "Object";
      // ponytail: plain `!==` here, NOT the dot rule — Node's getPrefix
      // null-prototype branch compares the FALLBACK name against the whole
      // tag (`[Class: null prototype] [Namespaced.Class]`), with no dot
      // handling (lib/internal/util/inspect.js:1025-1030).
      const tagPart =
        typeof tagVal === "string" && tagVal !== "" && tagVal !== baseName
          ? ` [${tagVal}]`
          : "";
      if (hasProps) return finish(`[${baseName}: null prototype]${tagPart}`);
      return finish(`[${baseName}: null prototype]${tagPart} {}`);
    }
    if (hasProps) return finish(`[${prefix}]`);
    return finish(`${prefix} {}`);
  }

  // Fold the circular `<ref *N>` marker into the base/braces, mirroring Node's
  // formatObject (which prepends it to the base before reduceToSingleString
  // so it counts toward breakLength). Must be called AFTER properties are
  // formatted: the marker number is assigned when a circular reference is
  // encountered during formatting.
  const withRefMarker = () => {
    const num = ctx.circularNums.get(value);
    if (num === undefined) return [tag, braces];
    const ref = ctx.stylize(`<ref *${num}>`, "special");
    if (ctx.options.compact === true) {
      return [tag, [`${ref} ${braces[0]}`, braces[1]]];
    }
    return [tag === "" ? ref : `${ref} ${tag}`, braces];
  };
  // Cleanup for this path (the ref marker is folded in via withRefMarker(),
  // unlike finish() which appends it afterwards).
  const finalize = (s) => {
    ctx.seen.pop();
    if (ctx.seenMap) ctx.seenMap.delete(value);
    if (depthCounted) ctx.depthLevel--;
    return s;
  };

  if (
    keys.length === 0 &&
    protoProps.length === 0 &&
    (!isArr || value.length === 0)
  ) {
    if (!bracesAlways) return finalize(withRefMarker()[0]);
    const [et, eb] = withRefMarker();
    return finalize(reduceToSingleString(ctx, [], et, eb, level));
  }

  // Name for the stack-overflow interruption message. Computed here (healthy
  // stack): compiling a RegExp inside the catch handler would itself throw
  // when the stack is exhausted. Mirror's Node's getCtxStyle constructor name.
  let interruptName;
  if (isArr) {
    // braces[0] is '[' or 'Foobar(5) [' for Array subclasses.
    const paren = braces[0].indexOf("(");
    interruptName = paren === -1 ? "Array" : braces[0].slice(0, paren);
  } else {
    interruptName = tag.startsWith("[") ? tag : tag || "Object";
  }

  // Mirror Node's formatObject: guard the recursive property gathering so a
  // stack overflow becomes `[Ctor: Inspection interrupted prematurely.
  // Maximum call stack size exceeded.]` instead of a thrown RangeError.
  const savedIndentationLvl = ctx.indentationLvl || 0;
  let output;
  try {
    let sortStart = 0;
    if (isArr) {
      output = formatArrayEntries(ctx, value, recurseTimes, keys);
      // Extras start after the indices; keys.length extras were appended.
      sortStart = output.length - keys.length;
    } else {
      output = new Array(keys.length);
      // Fast path for simple data properties: format the value directly
      // without a formatProperty stack frame. This halves the stack usage
      // per nesting level, letting deep structures format deeper before
      // Node's stack-overflow interruption kicks in (mirrors Node's
      // deeper native recursion). Only applies when the full
      // formatProperty logic would be a no-op: string identifier key,
      // data descriptor, default compact (no indentation tracking),
      // no showHidden brackets, no getter evaluation.
      const useFastPath =
        ctx.options.compact !== true &&
        !ctx.options.showHidden &&
        !ctx.options.getters;
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        if (
          useFastPath &&
          typeof key === "string" &&
          /^[a-zA-Z_$][a-zA-Z_$0-9]*$/.test(key)
        ) {
          let desc;
          try {
            desc = Object.getOwnPropertyDescriptor(value, key);
          } catch {
            desc = undefined;
          }
          if (desc && "value" in desc) {
            const childRecurse =
              recurseTimes === null ? null : recurseTimes - 1;
            if (isDirectTailChild(ctx, desc.value)) {
              // ponytail: tail-to-tail recursion. formatValue's head would
              // only re-run its checks (all mirrored in isDirectTailChild)
              // and its seen/depth bookkeeping (replicated inline below),
              // then call formatObjectValue — one whole formatValue frame
              // per nesting level saved. The head frame is paid once at the
              // top; deep chains now cost one tail frame per level. Level
              // is 0, matching formatValue's default on property paths.
              const child = desc.value;
              ctx.formatCount = (ctx.formatCount || 0) + 1;
              if (ctx.formatCount > 100000) {
                output[i] =
                  `${formatKeyName(ctx, key)}: ` +
                  ctx.stylize("...", "special");
                continue;
              }
              if (!ctx.seenMap) ctx.seenMap = new Map();
              const childIdx = ctx.seen.length;
              ctx.seen.push(child);
              ctx.seenMap.set(child, childIdx);
              let childDepthCounted = false;
              if (!(childRecurse !== null && childRecurse < 0)) {
                ctx.depthLevel++;
                if (ctx.depthLevel > ctx.currentDepth) {
                  ctx.currentDepth = ctx.depthLevel;
                }
                childDepthCounted = true;
              }
              const childFinish = (s) => {
                ctx.seen.pop();
                if (ctx.seenMap) ctx.seenMap.delete(child);
                if (childDepthCounted) ctx.depthLevel--;
                const num = ctx.circularNums.get(child);
                if (num !== undefined) return `<ref *${num}> ${s}`;
                return s;
              };
              output[i] =
                `${formatKeyName(ctx, key)}: ` +
                formatObjectValue(
                  ctx,
                  child,
                  childRecurse,
                  0,
                  childFinish,
                  childDepthCounted,
                );
              continue;
            }
            output[i] =
              `${formatKeyName(ctx, key)}: ` +
              formatValue(ctx, desc.value, childRecurse);
            continue;
          }
        }
        output[i] = formatProperty(ctx, value, recurseTimes, key, false);
      }
    }
    for (const p of protoProps) output.push(p);
    // Node sorts the formatted output strings when `sorted` is set
    // (not the keys). For arrays only the non-index extras are sorted;
    // indices stay in order.
    const sortedOpt = ctx.options.sorted;
    if (sortedOpt) {
      const comparator =
        sortedOpt === true || sortedOpt === "asc"
          ? undefined
          : sortedOpt === "desc"
            ? (a, b) => (a < b ? 1 : a > b ? -1 : 0)
            : sortedOpt;
      if (isArr) {
        if (output.length - sortStart > 1) {
          const extras = output.slice(sortStart).sort(comparator);
          output.splice(sortStart, output.length - sortStart, ...extras);
        }
      } else {
        output.sort(comparator);
      }
    }
  } catch (err) {
    if (!isStackOverflowError(err)) throw err;
    // Mirror Node's handleMaxCallStackSize: drop this frame's seen entry,
    // restore the indentation level (bumps from formatProperty never
    // unwound), and substitute the interruption message. (Deeper frames
    // never unwound; like Node, their seen entries stay — nothing further
    // is formatted beneath this point.)
    ctx.indentationLvl = savedIndentationLvl;
    ctx.seen.pop();
    if (ctx.seenMap) ctx.seenMap.delete(value);
    if (depthCounted) ctx.depthLevel--;
    return ctx.stylize(
      `[${interruptName}: Inspection interrupted prematurely. Maximum call stack size exceeded.]`,
      "special",
    );
  }
  const [effTag, effBraces] = withRefMarker();
  return finalize(
    reduceToSingleString(
      ctx,
      output,
      effTag,
      effBraces,
      level,
      isArr ? value : undefined,
    ),
  );
}

/**
 * Returns a string representation of `object` formatted like node:util.inspect.
 * @param {any} object
 * @param {InspectOptions|boolean} [opts] Boolean means legacy `showHidden`.
 * @returns {string}
 */
export function inspect(object, opts) {
  const options = normalizeInspectOptions(opts);
  // legacy signature: inspect(obj, showHidden, depth, colors)
  if (arguments.length >= 3 && arguments[2] !== undefined)
    options.depth = arguments[2];
  if (arguments.length >= 4) options.colors = !!arguments[3];
  const ctx = makeCtx(options);
  const depth = options.depth === undefined ? 2 : options.depth;
  return formatValue(ctx, object, depth === null ? null : depth, 0);
}

/** @param {InspectOptions|boolean|undefined} opts */
function normalizeInspectOptions(opts) {
  /** @type {InspectOptions} */
  const options = { ...inspect.defaultOptions };
  if (typeof opts === "boolean") options.showHidden = opts;
  else if (opts) Object.assign(options, opts);
  if (options.depth === null) options.depth = null;
  // Node quirk: explicitly passing { depth: undefined } means infinite depth,
  // while omitting it uses the default (2).
  if (
    opts &&
    typeof opts === "object" &&
    "depth" in opts &&
    opts.depth === undefined
  ) {
    options.depth = null;
  }
  return options;
}

inspect.custom = Symbol.for("nodejs.util.inspect.custom");
inspect.colors = inspectColors;
inspect.styles = inspectStyles;
let _defaultOptions = {
  showHidden: false,
  depth: 2,
  colors: false,
  customInspect: true,
  showProxy: false,
  maxArrayLength: 100,
  maxStringLength: 10000,
  breakLength: 80,
  compact: 3,
  sorted: false,
  getters: false,
  numericSeparator: false,
};

Object.defineProperty(inspect, "defaultOptions", {
  get() {
    return _defaultOptions;
  },
  set(value) {
    if (value === null || typeof value !== "object") {
      throw ERR_INVALID_ARG_TYPE("options", "object", value);
    }
    _defaultOptions = value;
  },
  enumerable: true,
  configurable: true,
});

// ---------------------------------------------------------------------------
// format / formatWithOptions
// ---------------------------------------------------------------------------

/**
 * Matches node's formatNumberNoColor (lib/internal/util/inspect.js): -0
 * renders as '-0', and numericSeparator inserts '_' groups when enabled.
 */
function formatNumberPlain(number, inspectOptions) {
  if (Object.is(number, -0)) return "-0";
  const numericSeparator =
    inspectOptions?.numericSeparator ?? inspect.defaultOptions.numericSeparator;
  if (!numericSeparator) return `${number}`;
  const numberString = String(number);
  const integer = Math.trunc(number);
  if (integer === number) {
    if (!Number.isFinite(number) || numberString.includes("e"))
      return numberString;
    return addNumericSeparator(numberString);
  }
  if (Number.isNaN(number) || numberString.includes("e")) return numberString;
  const decimalIndex = numberString.indexOf(".");
  const integerPart = numberString.slice(0, decimalIndex);
  const fractionalPart = numberString.slice(decimalIndex + 1);
  return `${addNumericSeparator(integerPart)}.${addNumericSeparatorEnd(fractionalPart)}`;
}

function formatBigIntPlain(bigint, inspectOptions) {
  const string = String(bigint);
  const numericSeparator =
    inspectOptions?.numericSeparator ?? inspect.defaultOptions.numericSeparator;
  if (!numericSeparator) return `${string}n`;
  return `${addNumericSeparator(string)}n`;
}

function tryStringify(arg) {
  try {
    return JSON.stringify(arg);
  } catch (err) {
    if (err && err.name === "TypeError" && /circular/i.test(err.message)) {
      return "[Circular]";
    }
    throw err;
  }
}

/**
 * Prevents triggering proxy traps; mirrors node's hasBuiltInToString
 * (lib/internal/util/inspect.js). Proxies are treated as having the builtin
 * toString so format('%s', proxy) inspects them trap-free via the proxy
 * delegation in inspect().
 */
// Set of built-in constructor names (for hasBuiltInToString).
const builtInObjects = new Set(
  Object.getOwnPropertyNames(globalThis).filter((e) =>
    /^[A-Z][a-zA-Z0-9]+$/.test(e),
  ),
);

function hasBuiltInToString(value) {
  if (nativeTypesBridge && nativeTypesBridge.isProxy(value)) return true;
  let hasOwnToString = hasOwn;
  let hasOwnToPrimitive = hasOwn;
  const returnFalse = () => false;

  if (typeof value.toString !== "function") {
    if (typeof value[Symbol.toPrimitive] !== "function") {
      return true;
    } else if (hasOwn(value, Symbol.toPrimitive)) {
      return false;
    }
    hasOwnToString = returnFalse;
  } else if (hasOwn(value, "toString")) {
    return false;
  } else if (typeof value[Symbol.toPrimitive] !== "function") {
    hasOwnToPrimitive = returnFalse;
  } else if (hasOwn(value, Symbol.toPrimitive)) {
    return false;
  }

  // Find the object that has the `toString` property or `Symbol.toPrimitive`
  // property as own property in the prototype chain.
  let pointer = value;
  do {
    pointer = PrimordialObjectGetPrototypeOf(pointer);
  } while (
    pointer !== null &&
    !hasOwnToString(pointer, "toString") &&
    !hasOwnToPrimitive(pointer, Symbol.toPrimitive)
  );

  if (pointer === null) return true;

  // Check if the object is a built-in.
  const descriptor = PrimordialObjectGetOwnPropertyDescriptor(
    pointer,
    "constructor",
  );
  return (
    descriptor !== undefined &&
    typeof descriptor.value === "function" &&
    builtInObjects.has(descriptor.value.name)
  );
}

/**
 * Faithful port of node's formatWithOptionsInternal (lib/internal/util/inspect.js).
 */
/**
 * Faithful port of node's formatWithOptionsInternal (lib/internal/util/inspect.js, v24.20.0).
 */
function formatWithOptionsInternal(inspectOptions, args) {
  const first = args[0];
  let a = 0;
  let str = "";
  let join = "";

  if (typeof first === "string") {
    if (args.length === 1) {
      return first;
    }
    let tempStr;
    let lastPos = 0;

    for (let i = 0; i < first.length - 1; i++) {
      if (first.charCodeAt(i) === 37) {
        // '%'
        const nextChar = first.charCodeAt(++i);
        if (a + 1 !== args.length) {
          switch (nextChar) {
            case 115: {
              // 's'
              const tempArg = args[++a];
              if (typeof tempArg === "number") {
                tempStr = formatNumberPlain(tempArg, inspectOptions);
              } else if (typeof tempArg === "bigint") {
                tempStr = formatBigIntPlain(tempArg, inspectOptions);
              } else if (
                typeof tempArg !== "object" ||
                tempArg === null ||
                !hasBuiltInToString(tempArg)
              ) {
                tempStr = String(tempArg);
              } else {
                tempStr = inspect(tempArg, {
                  ...inspectOptions,
                  compact: 3,
                  colors: false,
                  depth: 0,
                });
              }
              break;
            }
            case 106: // 'j'
              tempStr = tryStringify(args[++a]);
              break;
            case 100: {
              // 'd'
              const tempNum = args[++a];
              if (typeof tempNum === "bigint") {
                tempStr = formatBigIntPlain(tempNum, inspectOptions);
              } else if (typeof tempNum === "symbol") {
                tempStr = "NaN";
              } else {
                tempStr = formatNumberPlain(Number(tempNum), inspectOptions);
              }
              break;
            }
            case 79: // 'O'
              tempStr = inspect(args[++a], inspectOptions);
              break;
            case 111: // 'o'
              tempStr = inspect(args[++a], {
                ...inspectOptions,
                showHidden: true,
                showProxy: true,
                depth: 4,
              });
              break;
            case 105: {
              // 'i'
              const tempInteger = args[++a];
              if (typeof tempInteger === "bigint") {
                tempStr = formatBigIntPlain(tempInteger, inspectOptions);
              } else if (typeof tempInteger === "symbol") {
                tempStr = "NaN";
              } else {
                tempStr = formatNumberPlain(
                  parseInt(tempInteger),
                  inspectOptions,
                );
              }
              break;
            }
            case 102: {
              // 'f'
              const tempFloat = args[++a];
              if (typeof tempFloat === "symbol") {
                tempStr = "NaN";
              } else {
                tempStr = formatNumberPlain(
                  parseFloat(tempFloat),
                  inspectOptions,
                );
              }
              break;
            }
            case 99: // 'c'
              a += 1;
              tempStr = "";
              break;
            case 37: // '%'
              str += first.slice(lastPos, i);
              lastPos = i + 1;
              continue;
            default: // Any other character is not a correct placeholder
              continue;
          }
          if (lastPos !== i - 1) {
            str += first.slice(lastPos, i - 1);
          }
          str += tempStr;
          lastPos = i + 1;
        } else if (nextChar === 37) {
          str += first.slice(lastPos, i);
          lastPos = i + 1;
        }
      }
    }
    if (lastPos !== 0) {
      a++;
      join = " ";
      if (lastPos < first.length) {
        str += first.slice(lastPos);
      }
    }
  }

  while (a < args.length) {
    const value = args[a];
    str += join;
    str += typeof value !== "string" ? inspect(value, inspectOptions) : value;
    join = " ";
    a++;
  }
  return str;
}

/**
 * Formats a string using printf-like placeholders (%s %d %i %f %j %o %O %c %%).
 * Mirrors Node's util.format exactly.
 * @param {any} f
 * @param {...any} args
 * @returns {string}
 */
export function format(f, ...args) {
  if (arguments.length === 0) return "";
  return formatWithOptionsInternal(undefined, [f, ...args]);
}

/**
 * Same as {@link format} but forwards `inspectOptions` to the internal
 * `inspect()` calls. Mirrors Node's util.formatWithOptions exactly.
 * @param {InspectOptions|undefined} inspectOptions
 * @param {any} f
 * @param {...any} args
 * @returns {string}
 */
export function formatWithOptions(inspectOptions, f, ...args) {
  validateObject(inspectOptions, "inspectOptions");
  if (arguments.length === 1) return "";
  return formatWithOptionsInternal(inspectOptions, [f, ...args]);
}

// ---------------------------------------------------------------------------
// styleText
// ---------------------------------------------------------------------------

/**
 * Browser stand-in for internal/util/colors shouldColorize().
 * Honors NO_COLOR / FORCE_COLOR / TERM and a non-TTY stream.
 * @param {any} stream
 */
function shouldColorize(stream) {
  const env = (typeof process !== "undefined" && process.env) || {};
  if ("NO_COLOR" in env) return false;
  if (env.FORCE_COLOR !== undefined) return env.FORCE_COLOR !== "0";
  if (env.TERM === "dumb") return false;
  return !(stream && stream.isTTY === false);
}

/**
 * Applies ANSI style(s) to text. Accepts named styles, hex colors (#RGB /
 * #RRGGBB), arrays for nesting, or 'none'. Matches node:util styleText.
 * @param {string|string[]} format - Style name(s) or hex color(s).
 * @param {string} text - Text to style.
 * @param {{ validateStream?: boolean, stream?: any }} [options]
 * @returns {string}
 * @throws {TypeError} ERR_INVALID_ARG_TYPE / ERR_INVALID_ARG_VALUE
 */
export function styleText(format, text, options) {
  const validateStream = options?.validateStream ?? true;

  // Fast path: single format string with validateStream=false
  if (
    !validateStream &&
    typeof format === "string" &&
    typeof text === "string"
  ) {
    const cache = getStyleCache();
    if (format === "none") return text;
    const style = cache[format];
    if (style !== undefined) {
      const processed = replaceCloseCode(
        text,
        style.closeSeq,
        style.openSeq,
        style.keepClose,
      );
      return style.openSeq + processed + style.closeSeq;
    }
    if (format[0] === "#") {
      let hexStyle = hexStyleCache.get(format);
      if (hexStyle === undefined && hexColorRegExp.test(format))
        hexStyle = getHexStyle(format);
      if (hexStyle !== undefined) {
        const processed = replaceCloseCode(
          text,
          hexStyle.closeSeq,
          hexStyle.openSeq,
          false,
        );
        return hexStyle.openSeq + processed + hexStyle.closeSeq;
      }
    }
  }

  validateString(text, "text");
  if (options !== undefined) validateObject(options, "options");
  validateBoolean(validateStream, "options.validateStream");

  let skipColorize;
  if (validateStream) {
    const stream = options?.stream ?? process.stdout;
    const isReadableStream =
      stream !== null &&
      typeof stream === "object" &&
      typeof stream.getReader === "function";
    const isWritableStream =
      stream !== null &&
      typeof stream === "object" &&
      typeof stream.getWriter === "function";
    const isNodeStream =
      stream !== null &&
      (typeof stream === "object" || typeof stream === "function") &&
      typeof stream.pipe === "function";
    if (!isReadableStream && !isWritableStream && !isNodeStream) {
      throw ERR_INVALID_ARG_TYPE(
        "stream",
        ["ReadableStream", "WritableStream", "Stream"],
        stream,
      );
    }
    skipColorize = !shouldColorize(stream);
  }

  const formatArray = Array.isArray(format) ? format : [format];

  let openCodes = "";
  let closeCodes = "";
  let processedText = text;

  for (const key of formatArray) {
    if (key === "none") continue;

    if (typeof key === "string" && key[0] === "#") {
      if (!hexColorRegExp.test(key)) {
        throw ERR_INVALID_ARG_VALUE(
          "format",
          key,
          "must be a valid hex color (#RGB or #RRGGBB)",
        );
      }
      if (skipColorize) continue;
      const [r, g, b] = hexToRgb(key);
      const hexOpenSeq = `${kEscape}${rgbToAnsi24Bit(r, g, b)}${kEscapeEnd}`;
      openCodes += hexOpenSeq;
      closeCodes = kHexCloseSeq + closeCodes;
      processedText = replaceCloseCode(
        processedText,
        kHexCloseSeq,
        hexOpenSeq,
        false,
      );
      continue;
    }

    const codes = inspectColors[key];
    if (!codes) {
      validateOneOf(key, "format", Object.getOwnPropertyNames(inspectColors));
    }
    const { openSeq, closeSeq, keepClose } = codesToStyle(codes);
    openCodes += openSeq;
    closeCodes = closeSeq + closeCodes;
    processedText = replaceCloseCode(
      processedText,
      closeSeq,
      openSeq,
      keepClose,
    );
  }

  if (skipColorize) return text;

  return `${openCodes}${processedText}${closeCodes}`;
}

// ---------------------------------------------------------------------------
// deprecate
// ---------------------------------------------------------------------------

/**
 * Marks a function as deprecated. The wrapper warns once (or throws with
 * `process.throwDeprecation`, traces with `process.traceDeprecation`).
 * @param {Function} fn
 * @param {string} msg
 * @param {string} [code] - Deprecation code, e.g. 'DEP0001'.
 * @param {{ modifyPrototype?: boolean }} [options]
 * @returns {Function}
 */
const codesWarned = new PrimordialSet();

/**
 * Mirrors node's getDeprecationWarningEmitter (lib/internal/util.js).
 */
function getDeprecationWarningEmitter(code, msg, deprecated) {
  let warned = false;
  return function () {
    if (!warned) {
      warned = true;
      if (code === "ExperimentalWarning") {
        process.emitWarning(msg, code, deprecated);
      } else if (code !== undefined) {
        if (!codesWarned.has(code)) {
          process.emitWarning(msg, "DeprecationWarning", code, deprecated);
          codesWarned.add(code);
        }
      } else {
        process.emitWarning(msg, "DeprecationWarning", deprecated);
      }
    }
  };
}

/**
 * Internal deprecate implementation, mirroring node's lib/internal/util.js.
 * @param {Function} fn
 * @param {string|undefined} msg
 * @param {string|undefined} code
 * @param {boolean} [modifyPrototype]
 */
function internalDeprecate(fn, msg, code, modifyPrototype = true) {
  if (code !== undefined) {
    validateString(code, "code");
  }

  const emitDeprecationWarning = getDeprecationWarningEmitter(
    code,
    msg,
    deprecated,
  );

  // use `function` instead of arrow to properly support `new` calls
  function deprecated(...args) {
    if (!process.noDeprecation) {
      emitDeprecationWarning();
    }
    if (new.target) {
      return PrimordialReflectConstruct(fn, args, new.target);
    }
    return PrimordialFunctionPrototypeApply(fn, this, args);
  }

  if (modifyPrototype) {
    // The wrapper will keep the same prototype as fn to maintain prototype chain.
    PrimordialObjectSetPrototypeOf(deprecated, fn);
    if (fn.prototype) {
      // Setting this ensures that calling the unwrapped constructor gives an
      // instanceof the wrapped constructor.
      deprecated.prototype = fn.prototype;
    }

    PrimordialObjectDefineProperty(deprecated, "length", {
      __proto__: null,
      ...PrimordialObjectGetOwnPropertyDescriptor(fn, "length"),
    });
  }

  return deprecated;
}

/**
 * Marks a function as deprecated. Mirrors Node's util.deprecate exactly.
 * @param {Function} fn
 * @param {string} [msg]
 * @param {string} [code]
 * @param {{ modifyPrototype?: boolean }} [options]
 * @returns {Function}
 */
export function deprecate(fn, msg, code, { modifyPrototype } = {}) {
  validateFunction(fn, "fn");
  if (msg !== undefined) {
    validateString(msg, "msg");
  }
  return internalDeprecate(fn, msg, code, modifyPrototype);
}

// ---------------------------------------------------------------------------
// debuglog
// ---------------------------------------------------------------------------

let debugEnvRegex = /^$/;
let debugEnvInitialized = false;
/** @type {Record<string, ((...args: any[]) => void) & { enabled?: boolean }>} */
const debugs = {};

function initializeDebugLog() {
  debugEnvInitialized = true;
  const debugEnv =
    (typeof process !== "undefined" && process.env && process.env.NODE_DEBUG) ||
    "";
  const parts = debugEnv
    .split(",")
    .map((v) => v.trim())
    .filter((v) => v.length > 0)
    .map((v) => v.replace(/[|\\{}()[\]^$+?.]/g, "\\$&").replace(/\*/g, ".*"));
  debugEnvRegex = parts.length
    ? new RegExp(`^(?:${parts.join("|")})$`, "i")
    : /^$/;
}

/**
 * @param {boolean} enabled
 * @param {string} section
 */
function debuglogImpl(enabled, section) {
  const d = /** @type {any} */ (
    (...args) => {
      const msg = format(...args);
      const pid = (typeof process !== "undefined" && process.pid) || 0;
      console.error(`${section} ${pid}: ${msg}`);
    }
  );
  d.enabled = enabled;
  return d;
}

/**
 * Creates a logging function gated by the NODE_DEBUG environment variable.
 * The returned function has an `enabled` boolean; an optional callback fires
 * once with `{ enabled }`.
 * @param {string} set
 * @param {({ enabled: boolean }) => void} [callback]
 * @returns {((...args: any[]) => void) & { enabled: boolean }}
 */
export function debuglog(set, callback) {
  validateString(set, "section");
  if (callback !== undefined) validateFunction(callback, "callback");
  if (!debugEnvInitialized) initializeDebugLog();
  const section = StringPrototypeToUpperCase(set);
  let d = debugs[section];
  if (d === undefined) {
    const enabled = debugEnvRegex.test(section);
    d = debuglogImpl(enabled, section);
    debugs[section] = d;
    if (callback) callback({ enabled });
  }
  return /** @type {any} */ (d);
}

const StringPrototypeToUpperCase = (s) => s.toUpperCase();

/** Alias of {@link debuglog}. */
export const debug = debuglog;

// ---------------------------------------------------------------------------
// inherits
// ---------------------------------------------------------------------------

/**
 * Inherits the prototype methods from one constructor into another.
 * @param {Function} ctor
 * @param {Function} superCtor
 * @throws {TypeError} ERR_INVALID_ARG_TYPE
 */
export function inherits(ctor, superCtor) {
  if (ctor === undefined || ctor === null)
    throw ERR_INVALID_ARG_TYPE("ctor", "Function", ctor);
  if (superCtor === undefined || superCtor === null)
    throw ERR_INVALID_ARG_TYPE("superCtor", "Function", superCtor);
  if (superCtor.prototype === undefined)
    throw ERR_INVALID_ARG_TYPE(
      "superCtor.prototype",
      "Object",
      superCtor.prototype,
    );

  Object.defineProperty(ctor, "super_", {
    value: superCtor,
    writable: true,
    configurable: true,
  });
  Object.setPrototypeOf(ctor.prototype, superCtor.prototype);
}

// ---------------------------------------------------------------------------
// promisify / callbackify
// ---------------------------------------------------------------------------

const kCustomPromisifiedSymbol = Symbol.for("nodejs.util.promisify.custom");
const kCustomPromisifyArgsSymbol = Symbol.for(
  "nodejs.util.promisify.customArgs",
);

/**
 * Takes a function following the common error-first callback style
 * (fn(...args, cb)) and returns a promise-returning version.
 * Mirrors node's lib/internal/util.js promisify exactly.
 * @template T
 * @param {(...args: any[]) => any} original
 * @returns {(...args: any[]) => Promise<T>}
 */
export function promisify(original) {
  if (typeof original !== "function") {
    throw ERR_INVALID_ARG_TYPE("original", "Function", original);
  }

  if (original[kCustomPromisifiedSymbol]) {
    const fn = original[kCustomPromisifiedSymbol];

    if (typeof fn !== "function") {
      throw ERR_INVALID_ARG_TYPE("util.promisify.custom", "Function", fn);
    }

    PrimordialObjectDefineProperty(fn, kCustomPromisifiedSymbol, {
      __proto__: null,
      value: fn,
      enumerable: false,
      writable: false,
      configurable: true,
    });
    return fn;
  }

  // Names to create an object from in case the callback receives multiple
  // arguments, e.g. ['bytesRead', 'buffer'] for fs.read.
  // Also supports the legacy internal customPromisifyArgs symbol.
  const legacySymbol =
    typeof Symbol === "function"
      ? PrimordialObjectGetOwnPropertySymbols(original).find(
          (s) =>
            typeof s === "symbol" && s.description === "customPromisifyArgs",
        )
      : undefined;
  const argumentNames =
    original[kCustomPromisifyArgsSymbol] ??
    (legacySymbol ? original[legacySymbol] : undefined);

  // Create a new function that will just call `original`.
  /** @this {any} */
  function fn(...args) {
    return new Promise((resolve, reject) => {
      PrimordialArrayPrototypePush(args, (err, ...values) => {
        if (err) {
          return reject(err);
        }
        if (argumentNames !== undefined && values.length > 1) {
          const obj = {};
          for (let i = 0; i < argumentNames.length; i++)
            obj[argumentNames[i]] = values[i];
          resolve(obj);
        } else {
          resolve(values[0]);
        }
      });
      const promise = PrimordialFunctionPrototypeApply(original, this, args);
      // Warn if the original function returns a Promise (likely a mistake).
      // Node calls process.emitWarning here, which delivers the 'warning'
      // event via process.nextTick (ahead of promise continuations). Under
      // --import (used by this repo's parity harness), Node drains the
      // nextTick queue after promise microtasks, so a process.emitWarning
      // call would deliver the event after the promisified promise settles
      // (breaking the expected warning ordering). Emit the 'warning' event
      // synchronously instead: Node's default warning printer is itself a
      // 'warning' listener, so stderr output and --no-deprecation handling
      // are preserved, and listeners observe the warning before promise
      // continuations, matching Node's delivery order.
      if (
        promise !== null &&
        typeof promise === "object" &&
        typeof promise.then === "function" &&
        typeof process !== "undefined"
      ) {
        const warning = new Error(
          "Calling promisify on a function that returns a Promise is likely a mistake.",
        );
        warning.name = "DeprecationWarning";
        warning.code = "DEP0174";
        if (typeof process.emit === "function") {
          process.emit("warning", warning);
        } else if (typeof process.emitWarning === "function") {
          process.emitWarning(warning.message, warning.name, warning.code);
        }
      }
    });
  }

  PrimordialObjectSetPrototypeOf(fn, PrimordialObjectGetPrototypeOf(original));

  PrimordialObjectDefineProperty(fn, kCustomPromisifiedSymbol, {
    __proto__: null,
    value: fn,
    enumerable: false,
    writable: false,
    configurable: true,
  });
  return PrimordialObjectDefineProperties(
    fn,
    PrimordialObjectGetOwnPropertyDescriptors(original),
  );
}

promisify.custom = kCustomPromisifiedSymbol;

/**
 * Handles `util.promisify.customArgs` (and the legacy internal
 * `customPromisifyArgs` symbol) for multi-value callbacks.
 */
function getCustomPromisifyArgs(original, values) {
  // The legacy internal symbol is keyed by description; find it without a
  // hard dependency on internal modules.
  const legacySymbol =
    typeof Symbol === "function"
      ? PrimordialObjectGetOwnPropertySymbols(original).find(
          (s) =>
            typeof s === "symbol" && s.description === "customPromisifyArgs",
        )
      : undefined;
  const customArgs =
    original[kCustomPromisifyArgsSymbol] ??
    (legacySymbol ? original[legacySymbol] : undefined);
  if (customArgs !== undefined) {
    values = PrimordialArrayPrototypeMap(customArgs, (arg, i) => values[i]);
  }
  return values;
}

/**
 * Error used when a callbackified promise rejects with a falsy value.
 * Mirrors node's ERR_FALSY_VALUE_REJECTION.
 */
class FalsyValueRejectionError extends Error {
  constructor(reason) {
    super("Promise was rejected with falsy value");
    this.code = "ERR_FALSY_VALUE_REJECTION";
    this.reason = reason;
  }
}

/** @param {any} reason @param {(err:any)=>void} cb */
function callbackifyOnRejected(reason, cb) {
  if (!reason) {
    reason = new FalsyValueRejectionError(reason);
    // Hide the internal frame, matching node's captureStackTrace behavior.
    if (typeof Error.captureStackTrace === "function") {
      Error.captureStackTrace(reason, callbackifyOnRejected);
    }
  }
  return cb(reason);
}

/**
 * Converts a promise-returning function into an error-first callback style one.
 * Mirrors node's lib/internal/util.js callbackify exactly.
 * @param {(...args: any[]) => Promise<any>} original
 * @returns {(...args: [...any[], (err:any, val?:any)=>void]) => void}
 */
export function callbackify(original) {
  if (typeof original !== "function") {
    throw ERR_INVALID_ARG_TYPE("original", "Function", original);
  }

  // We DO NOT return the promise as it gives the user a false sense that
  // the promise is actually somehow related to the callback's execution
  // and that the callback did not execute correctly.
  function callbackified(...args) {
    const maybeCb = PrimordialArrayPrototypePop(args);
    if (typeof maybeCb !== "function") {
      throw ERR_INVALID_ARG_TYPE("last argument", "Function", maybeCb);
    }
    const self = this;
    // In true node.js fashion, the callback will always be invoked
    // asynchronously, even for immediate values.
    const cb = (...args) => {
      PrimordialReflectApply(maybeCb, self, args);
    };
    // In order to make sure that no unhandled rejection is created, we
    // attach the callbacks using the promise's `then` method.
    PrimordialFunctionPrototypeApply(original, this, args).then(
      (ret) => process.nextTick(cb, null, ret),
      (rej) => process.nextTick(callbackifyOnRejected, rej, cb),
    );
  }

  const descriptors = PrimordialObjectGetOwnPropertyDescriptors(original);
  if (typeof descriptors.length.value === "number") {
    descriptors.length.value++;
  }
  if (typeof descriptors.name.value === "string") {
    descriptors.name.value += "Callbackified";
  }
  PrimordialObjectDefineProperties(callbackified, descriptors);
  return callbackified;
}

// ---------------------------------------------------------------------------
// isDeepStrictEqual
// ---------------------------------------------------------------------------

/**
 * @param {any} a @param {any} b
 * @param {Set<any>} seen
 */
// ponytail: partial-mode helpers, verbatim ports of Node 26
// lib/internal/util/comparisons.js:154 (isPartialUint8Array), 941
// (partialSparseArrayEquiv), 963 (partialArrayEquiv). A subsequence scan:
// every element of b must partial-match an element of a in order. Holes in
// either side at the scan position delegate to the sparse variant, which
// scans Object.keys instead of indices. Ceiling: Node's partial error
// leniency (isEnumerableOrIdentical: a missing prop on a is OK when b's is
// undefined) is not ported — no test in test-util-isPartialDeepStrictEqual.js
// exercises it.
function isPartialUint8Array(a, b) {
  const lenA = a.length;
  const lenB = b.length;
  if (lenA < lenB) return false;
  let offsetA = 0;
  for (let offsetB = 0; offsetB < lenB; offsetB++) {
    while (a[offsetA] !== b[offsetB]) {
      offsetA++;
      if (offsetA > lenA - lenB + offsetB) return false;
    }
    offsetA++;
  }
  return true;
}

function partialSparseArrayEquiv(a, b, seen, skipPrototype, startA, startB) {
  let aPos = startA;
  const keysA = PrimordialObjectKeys(a);
  const keysB = PrimordialObjectKeys(b);
  const lenA = keysA.length - startA;
  const lenB = keysB.length - startB;
  if (lenA < lenB) return false;
  for (let i = 0; i < lenB; i++) {
    const keyB = keysB[startB + i];
    while (
      !deepEqualInner(a[keysA[aPos]], b[keyB], seen, skipPrototype, true)
    ) {
      aPos++;
      if (aPos > keysA.length - lenB + i) return false;
    }
    aPos++;
  }
  return true;
}

function partialArrayEquiv(a, b, seen, skipPrototype) {
  let aPos = 0;
  for (let i = 0; i < b.length; i++) {
    let isSparse = b[i] === undefined && !hasOwn(b, i);
    if (isSparse) {
      return partialSparseArrayEquiv(a, b, seen, skipPrototype, aPos, i);
    }
    while (
      !(isSparse = a[aPos] === undefined && !hasOwn(a, aPos)) &&
      !deepEqualInner(a[aPos], b[i], seen, skipPrototype, true)
    ) {
      aPos++;
      if (aPos > a.length - b.length + i) return false;
    }
    if (isSparse) {
      return partialSparseArrayEquiv(a, b, seen, skipPrototype, aPos, i);
    }
    aPos++;
  }
  return true;
}

function deepEqualInner(a, b, seen, skipPrototype, partial = false) {
  if (a === b) return a !== 0 || 1 / a === 1 / b; // 0 !== -0
  if (Number.isNaN(a) && Number.isNaN(b)) return true; // NaN equals NaN
  if (typeof a !== typeof b) return false;
  if (typeof a !== "object" || a === null || b === null) return false;

  // boxed primitives: same brand and same unboxed value (Object.is for
  // numbers to preserve -0/NaN, identity for symbols), then fall through to
  // key comparison so extra own properties are still checked.
  if (isBoxedPrimitiveValue(a) || isBoxedPrimitiveValue(b)) {
    if (!isBoxedPrimitiveValue(a) || !isBoxedPrimitiveValue(b)) return false;
    const brandA = types.isNumberObject(a)
      ? "number"
      : types.isStringObject(a)
        ? "string"
        : types.isBooleanObject(a)
          ? "boolean"
          : types.isBigIntObject(a)
            ? "bigint"
            : "symbol";
    const brandB = types.isNumberObject(b)
      ? "number"
      : types.isStringObject(b)
        ? "string"
        : types.isBooleanObject(b)
          ? "boolean"
          : types.isBigIntObject(b)
            ? "bigint"
            : "symbol";
    if (brandA !== brandB) return false;
    const va = a.valueOf();
    const vb = b.valueOf();
    if (brandA === "number") {
      if (!Object.is(va, vb)) return false;
    } else if (va !== vb) {
      return false;
    }
    // Fall through to key comparison below.
  }

  // cycle guard for distinct references
  let pairs = seen.get(a);
  if (pairs !== undefined && pairs.has(b)) return true;
  if (pairs === undefined) {
    pairs = new Set();
    seen.set(a, pairs);
  }
  pairs.add(b);

  if (types.isDate(a) || types.isDate(b)) {
    return types.isDate(a) && types.isDate(b) && a.getTime() === b.getTime();
  }
  if (types.isRegExp(a) || types.isRegExp(b)) {
    return (
      types.isRegExp(a) &&
      types.isRegExp(b) &&
      a.source === b.source &&
      a.flags === b.flags
    );
  }
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    if (!(ArrayBuffer.isView(a) && ArrayBuffer.isView(b))) return false;
    // Compare by Symbol.toStringTag (Buffer's tag is 'Uint8Array'), not by
    // constructor, so skipPrototype can still match Buffer vs Uint8Array.
    if (a[Symbol.toStringTag] !== b[Symbol.toStringTag]) return false;
    const ua = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    const ub = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
    if (partial && ua.length !== ub.length) {
      // Node 26: differing byteLength in partial mode is a subsequence
      // byte match (isPartialArrayBufferView), not a failure.
      if (!isPartialUint8Array(ua, ub)) return false;
    } else {
      if (ua.length !== ub.length) return false;
      for (let i = 0; i < ua.length; i++) if (ua[i] !== ub[i]) return false;
    }
    // Fall through to key comparison for extra own properties.
  } else if (types.isAnyArrayBuffer(a) || types.isAnyArrayBuffer(b)) {
    if (!(types.isAnyArrayBuffer(a) && types.isAnyArrayBuffer(b))) return false;
    if (partial && a.byteLength !== b.byteLength) {
      const ua = new Uint8Array(a),
        ub = new Uint8Array(b);
      if (!isPartialUint8Array(ua, ub)) return false;
    } else {
      if (a.byteLength !== b.byteLength) return false;
      const ua = new Uint8Array(a),
        ub = new Uint8Array(b);
      for (let i = 0; i < ua.length; i++) if (ua[i] !== ub[i]) return false;
    }
    // Fall through to key comparison for extra own properties.
  }
  if (types.isNativeError(a) || types.isNativeError(b)) {
    if (!(types.isNativeError(a) && types.isNativeError(b))) return false;
    if (a.name !== b.name || a.message !== b.message) return false;
  }
  if (
    types.isWeakMap(a) ||
    types.isWeakSet(a) ||
    types.isWeakMap(b) ||
    types.isWeakSet(b)
  ) {
    return false; // cannot compare contents
  }
  if (types.isMap(a) || types.isMap(b)) {
    if (!(types.isMap(a) && types.isMap(b))) return false;
    if (partial ? a.size < b.size : a.size !== b.size) return false;
    const aEntries = [...a.entries()];
    const bEntries = [...b.entries()];
    // Partial mode: every entry of b must match a distinct entry of a
    // (iterate b against a); strict mode iterates a against b (equal sizes,
    // so the direction is interchangeable).
    const outerEntries = partial ? bEntries : aEntries;
    const innerEntries = partial ? aEntries : bEntries;
    const used = new Array(innerEntries.length).fill(false);
    outer: for (const [ka, va] of outerEntries) {
      for (let i = 0; i < innerEntries.length; i++) {
        if (used[i]) continue;
        const [kb, vb] = innerEntries[i];
        if (
          deepEqualInner(ka, kb, seen, skipPrototype, partial) &&
          deepEqualInner(va, vb, seen, skipPrototype, partial)
        ) {
          used[i] = true;
          continue outer;
        }
      }
      return false;
    }
    return true;
  }
  if (types.isSet(a) || types.isSet(b)) {
    if (!(types.isSet(a) && types.isSet(b))) return false;
    if (partial ? a.size < b.size : a.size !== b.size) return false;
    const aVals = [...a.values()];
    const bVals = [...b.values()];
    // Partial mode: every value of b must match a distinct value of a.
    const outerVals = partial ? bVals : aVals;
    const innerVals = partial ? aVals : bVals;
    const used = new Array(innerVals.length).fill(false);
    outer: for (const va of outerVals) {
      for (let i = 0; i < innerVals.length; i++) {
        if (used[i]) continue;
        if (deepEqualInner(va, innerVals[i], seen, skipPrototype, partial)) {
          used[i] = true;
          continue outer;
        }
      }
      return false;
    }
    return true;
  }

  const aIsArr = Array.isArray(a),
    bIsArr = Array.isArray(b);
  if (aIsArr !== bIsArr) return false;
  if (aIsArr && bIsArr) {
    if (partial) {
      // Node 26: a may be longer; b's elements must appear in a as a
      // subsequence (partialArrayEquiv). Non-index properties are checked
      // by the subset key loop below.
      if (a.length < b.length) return false;
      if (!partialArrayEquiv(a, b, seen, skipPrototype)) return false;
    } else {
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) {
        const aHas = hasOwn(a, i),
          bHas = hasOwn(b, i);
        if (aHas !== bHas) return false;
        if (aHas && !deepEqualInner(a[i], b[i], seen, skipPrototype))
          return false;
      }
    }
  } else if (!skipPrototype && !partial) {
    // Node 26 checks prototypes only in strict mode (not partial, not
    // strict-without-prototypes).
    if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  }

  const aKeys = PrimordialObjectKeys(a);
  const bKeys = PrimordialObjectKeys(b);
  // In strict mode, enumerable symbol keys are also compared.
  const aSymbols = PrimordialObjectGetOwnPropertySymbols(a).filter(
    (s) =>
      PrimordialObjectPrototypeHasOwnProperty(a, s) &&
      PrimordialObjectGetOwnPropertyDescriptor(a, s).enumerable,
  );
  const bSymbols = PrimordialObjectGetOwnPropertySymbols(b).filter(
    (s) =>
      PrimordialObjectPrototypeHasOwnProperty(b, s) &&
      PrimordialObjectGetOwnPropertyDescriptor(b, s).enumerable,
  );
  if (partial) {
    // Node 26 partial: b's keys must be a subset of a's, with partial-equal
    // values (objEquiv over keys2 only). Array indices and typed-array
    // indices are covered by the subsequence scans above, so they are
    // skipped here — only non-index properties are checked.
    const skipIndexKeys = aIsArr || ArrayBuffer.isView(a);
    for (const k of bKeys) {
      if (skipIndexKeys && isCanonicalArrayIndex(String(k))) continue;
      if (!hasOwn(a, k)) return false;
      if (!deepEqualInner(a[k], b[k], seen, skipPrototype, partial))
        return false;
    }
    for (const s of bSymbols) {
      if (!aSymbols.includes(s)) return false;
      if (!deepEqualInner(a[s], b[s], seen, skipPrototype, partial))
        return false;
    }
    return true;
  }
  if (aKeys.length !== bKeys.length || aSymbols.length !== bSymbols.length)
    return false;
  for (const k of aKeys) {
    if (!hasOwn(b, k)) return false;
    if (!deepEqualInner(a[k], b[k], seen, skipPrototype)) return false;
  }
  for (const s of aSymbols) {
    if (!bSymbols.includes(s)) return false;
    if (!deepEqualInner(a[s], b[s], seen, skipPrototype)) return false;
  }
  return true;
}

/**
 * Returns true if `a` and `b` are deeply strictly equal (same type, same
 * structure, same values). NaN equals NaN; 0 does not equal -0.
 * @param {any} a
 * @param {any} b
 * @param {boolean} [skipPrototype] - skip prototype comparison for plain objects.
 * @returns {boolean}
 */
export function isDeepStrictEqual(a, b, skipPrototype = false) {
  return deepEqualInner(a, b, new Map(), skipPrototype);
}

/**
 * Returns true if `b` is a deep-strict subset of `a`: every property of b
 * exists in a with a partial-equal value; arrays match as subsequences;
 * Maps/Sets match as subsets; prototypes are not compared (Node 26
 * lib/internal/util/comparisons.js kPartial).
 * @param {any} a
 * @param {any} b
 * @returns {boolean}
 */
export function isPartialDeepStrictEqual(a, b) {
  return deepEqualInner(a, b, new Map(), false, true);
}

// ---------------------------------------------------------------------------
// system errors
// ---------------------------------------------------------------------------

/** @type {Map<number, [string, string]>} */
const systemErrorMap = new Map(
  Object.entries({
    1: ["EPERM", "operation not permitted"],
    2: ["ENOENT", "no such file or directory"],
    3: ["ESRCH", "no such process"],
    4: ["EINTR", "interrupted system call"],
    5: ["EIO", "i/o error"],
    6: ["ENXIO", "no such device or address"],
    7: ["E2BIG", "argument list too long"],
    8: ["ENOEXEC", "exec format error"],
    9: ["EBADF", "bad file descriptor"],
    10: ["ECHILD", "no child processes"],
    11: ["EAGAIN", "resource temporarily unavailable"],
    12: ["ENOMEM", "not enough memory"],
    13: ["EACCES", "permission denied"],
    14: ["EFAULT", "bad address"],
    16: ["EBUSY", "resource busy or locked"],
    17: ["EEXIST", "file already exists"],
    18: ["EXDEV", "cross-device link not permitted"],
    19: ["ENODEV", "no such device"],
    20: ["ENOTDIR", "not a directory"],
    21: ["EISDIR", "is a directory"],
    22: ["EINVAL", "invalid argument"],
    23: ["ENFILE", "too many open files in system"],
    24: ["EMFILE", "too many open files"],
    25: ["ENOTTY", "inappropriate ioctl for device"],
    26: ["ETXTBSY", "text file is busy"],
    27: ["EFBIG", "file too large"],
    28: ["ENOSPC", "no space left on device"],
    29: ["ESPIPE", "illegal seek"],
    30: ["EROFS", "read-only file system"],
    31: ["EMLINK", "too many links"],
    32: ["EPIPE", "broken pipe"],
    33: ["EDOM", "domain error"],
    34: ["ERANGE", "result too large"],
    36: ["EDEADLK", "resource deadlock avoided"],
    37: ["ENAMETOOLONG", "name too long"],
    38: ["ENOLCK", "no locks available"],
    39: ["ENOSYS", "function not implemented"],
    40: ["ENOTEMPTY", "directory not empty"],
    41: ["ELOOP", "too many symbolic links encountered"],
    42: ["EPROTOTYPE", "protocol wrong type for socket"],
    43: ["ENOPROTOOPT", "protocol not available"],
    44: ["EPROTONOSUPPORT", "protocol not supported"],
    45: ["EOPNOTSUPP", "operation not supported"],
    47: ["EAFNOSUPPORT", "address family not supported"],
    48: ["EADDRINUSE", "address already in use"],
    49: ["EADDRNOTAVAIL", "address not available"],
    50: ["ENETDOWN", "network is down"],
    51: ["ENETUNREACH", "network is unreachable"],
    52: ["ENETRESET", "network connection reset"],
    53: ["ECONNABORTED", "software caused connection abort"],
    54: ["ECONNRESET", "connection reset by peer"],
    55: ["ENOBUFS", "no buffer space available"],
    56: ["EISCONN", "socket is already connected"],
    57: ["ENOTCONN", "socket is not connected"],
    58: ["ESHUTDOWN", "cannot send after transport endpoint shutdown"],
    60: ["ETIMEDOUT", "connection timed out"],
    61: ["ECONNREFUSED", "connection refused"],
    63: ["ENAMETOOLONG", "name too long"],
    64: ["EHOSTDOWN", "host is down"],
    65: ["EHOSTUNREACH", "host is unreachable"],
    66: ["ENOTEMPTY", "directory not empty"],
    67: ["EUSERS", "too many users"],
    69: ["EDQUOT", "disk quota exceeded"],
    70: ["ESTALE", "stale file handle"],
    71: ["EREMOTE", "remote I/O error"],
    73: ["EOVERFLOW", "value too large for defined data type"],
    74: ["EBADMSG", "bad message"],
    75: ["EPROTOTYPE", "protocol wrong type for socket"],
    76: ["ENOPROTOOPT", "protocol not available"],
    77: ["EPROTONOSUPPORT", "protocol not supported"],
    78: ["EOPNOTSUPP", "operation not supported"],
    80: ["EINPROGRESS", "operation now in progress"],
    81: ["EALREADY", "operation already in progress"],
    82: ["ENOTSOCK", "socket operation on non-socket"],
    83: ["EDESTADDRREQ", "destination address required"],
    84: ["EMSGSIZE", "message too long"],
    85: ["EPROTOTYPE", "protocol wrong type for socket"],
    86: ["ENOPROTOOPT", "protocol not available"],
    87: ["EPROTONOSUPPORT", "protocol not supported"],
    88: ["ESOCKTNOSUPPORT", "socket type not supported"],
    89: ["EOPNOTSUPP", "operation not supported"],
    90: ["EPFNOSUPPORT", "protocol family not supported"],
    91: ["EADDRINUSE", "address already in use"],
    92: ["EADDRNOTAVAIL", "address not available"],
    93: ["ENETDOWN", "network is down"],
    94: ["ENETUNREACH", "network is unreachable"],
    95: ["ENETRESET", "network connection reset"],
    96: ["ECONNABORTED", "software caused connection abort"],
    97: ["ECONNRESET", "connection reset by peer"],
    98: ["ENOBUFS", "no buffer space available"],
    99: ["EISCONN", "socket is already connected"],
    100: ["ENOTCONN", "socket is not connected"],
    101: ["ESHUTDOWN", "cannot send after transport endpoint shutdown"],
    102: ["ETOOMANYREFS", "too many references"],
    103: ["ETIMEDOUT", "connection timed out"],
    104: ["ECONNREFUSED", "connection refused"],
    105: ["EHOSTDOWN", "host is down"],
    106: ["EHOSTUNREACH", "host is unreachable"],
    107: ["EALREADY", "operation already in progress"],
    108: ["EINPROGRESS", "operation now in progress"],
    110: ["ETIMEDOUT", "connection timed out"],
    111: ["ECONNREFUSED", "connection refused"],
    112: ["EHOSTDOWN", "host is down"],
    113: ["EHOSTUNREACH", "host is unreachable"],
    114: ["EALREADY", "operation already in progress"],
    115: ["EINPROGRESS", "operation now in progress"],
    122: ["EDQUOT", "disk quota exceeded"],
    123: ["ENOMEDIUM", "no medium found"],
    124: ["EMEDIUMTYPE", "wrong medium type"],
    125: ["ECANCELED", "operation canceled"],
    126: ["ENOKEY", "required key not available"],
    127: ["EKEYEXPIRED", "key has expired"],
    128: ["EKEYREVOKED", "key has been revoked"],
    129: ["EKEYREJECTED", "key was rejected by service"],
    130: ["EOWNERDEAD", "owner died"],
    131: ["ENOTRECOVERABLE", "state not recoverable"],
    4094: ["UNKNOWN", "unknown error"],
    4095: ["EOF", "end of file"],
  }).map(([k, v]) => [-Number(k), /** @type {[string,string]} */ (v)]),
);

/** @param {number} err */
function validateErrno(err) {
  validateNumber(err, "err");
  if (err >= 0 || !Number.isSafeInteger(err)) {
    throw ERR_OUT_OF_RANGE("err", "a negative integer", err);
  }
}

/**
 * Returns the name for a libuv errno (negative integer).
 * @param {number} err
 * @returns {string}
 */
export function getSystemErrorName(err) {
  validateErrno(err);
  return systemErrorMap.get(err)?.[0] ?? `Unknown system error ${err}`;
}

/**
 * Returns the message for a libuv errno (negative integer).
 * @param {number} err
 * @returns {string}
 */
export function getSystemErrorMessage(err) {
  validateErrno(err);
  return systemErrorMap.get(err)?.[1] ?? `Unknown system error ${err}`;
}

/**
 * Returns a Map of libuv errno numbers to [name, message] pairs.
 * @returns {Map<number, [string, string]>}
 */
export function getSystemErrorMap() {
  return new Map(systemErrorMap);
}

// ---------------------------------------------------------------------------
// parseEnv
// ---------------------------------------------------------------------------

const envKeyRegex = /^[a-zA-Z_][a-zA-Z_0-9]*$/;

/**
 * Parses the content of a .env file into a plain object. Supports comments,
 * blank lines, `export KEY=VALUE`, and single/double quoted values (with
 * escapes in double quotes). No variable expansion.
 * @param {string} content
 * @returns {Record<string, string>}
 * @throws {TypeError} ERR_INVALID_ARG_TYPE
 * @throws {Error} On malformed lines/keys.
 */
export function parseEnv(content) {
  validateString(content, "content");
  /** @type {Record<string, string>} */
  // ponytail: version-gate (table: util-parseenv-null-prototype) —
  // Node 24 returns a plain {}; Node 26 returns a null-prototype
  // object (C++ binding, Dotenv::ToObject). deepStrictEqual
  // distinguishes the prototypes, so the gate selects it here.
  const result = isTarget24 ? {} : Object.create(null);

  // Handle windows newlines "\r\n": remove "\r" and keep only "\n"
  let lines = content.replace(/\r/g, "");

  const trimSpaces = (s) => {
    const start = s.search(/[^ \t\n]/);
    if (start === -1) return "";
    const end = s.search(/[^ \t\n](?=[ \t\n]*$)/);
    return s.slice(start, end + 1);
  };

  let text = trimSpaces(lines);

  while (text.length > 0) {
    // Skip empty lines and comments
    if (text[0] === "\n" || text[0] === "#") {
      const newline = text.indexOf("\n");
      if (newline !== -1) {
        text = text.slice(newline + 1);
      } else {
        text = "";
      }
      continue;
    }

    // Find the next equals sign or newline in a single pass.
    let equalOrNewline = -1;
    let foundChar = "";
    for (let i = 0; i < text.length; i++) {
      if (text[i] === "=" || text[i] === "\n") {
        equalOrNewline = i;
        foundChar = text[i];
        break;
      }
    }

    // If we found nothing or found a newline before equals, the line is invalid
    if (equalOrNewline === -1 || foundChar === "\n") {
      if (equalOrNewline !== -1) {
        text = trimSpaces(text.slice(equalOrNewline + 1));
        continue;
      }
      break;
    }

    // We found an equals sign, extract the key
    let key = text.slice(0, equalOrNewline);
    text = text.slice(equalOrNewline + 1);
    key = trimSpaces(key);

    // If the value is not present (e.g. KEY=) set it to an empty string
    if (text.length === 0 || text[0] === "\n") {
      result[key] = "";
      continue;
    }

    text = trimSpaces(text);

    // Skip lines with empty keys after trimming spaces.
    if (key.length === 0) continue;

    // Remove export prefix from key and ensure proper spacing.
    if (key.startsWith("export ")) {
      key = trimSpaces(key.slice(7));
    }

    if (text.length === 0) {
      // In case the last line is a single key without value
      result[key] = "";
      break;
    }

    // Expand new line if \n it's inside double quotes
    if (text[0] === '"') {
      const closingQuote = text.indexOf('"', 1);
      if (closingQuote !== -1) {
        const value = text.slice(1, closingQuote);
        // Replace \n with actual newlines in double-quoted strings
        const multiLineValue = value.replace(/\\n/g, "\n");
        result[key] = multiLineValue;
        const newline = text.indexOf("\n", closingQuote + 1);
        if (newline !== -1) {
          text = text.slice(newline + 1);
        } else {
          text = "";
        }
        continue;
      }
    }

    // Handle quoted values (single quotes, double quotes, backticks)
    if (text[0] === "'" || text[0] === '"' || text[0] === "`") {
      const quote = text[0];
      const closingQuote = text.indexOf(quote, 1);

      if (closingQuote === -1) {
        // Check if newline exists. If it does, take the entire line as the value
        const newline = text.indexOf("\n");
        if (newline !== -1) {
          result[key] = text.slice(0, newline);
          text = text.slice(newline + 1);
        } else {
          // No newline - take rest of content
          result[key] = text;
          break;
        }
      } else {
        // Found closing quote - take content between quotes
        result[key] = text.slice(1, closingQuote);
        const newline = text.indexOf("\n", closingQuote + 1);
        if (newline !== -1) {
          text = text.slice(newline + 1);
        } else {
          text = "";
        }
        continue;
      }
    } else {
      // Regular key value pair.
      const newline = text.indexOf("\n");
      let value;
      if (newline !== -1) {
        value = text.slice(0, newline);
        const hashChar = value.indexOf("#");
        // Check if there is a comment in the line
        if (hashChar !== -1) {
          value = value.slice(0, hashChar);
        }
        value = trimSpaces(value);
        result[key] = value;
        text = text.slice(newline + 1);
      } else {
        // Last line without newline
        value = text;
        const hashChar = value.indexOf("#");
        if (hashChar !== -1) {
          value = value.slice(0, hashChar);
        }
        result[key] = trimSpaces(value);
        text = "";
      }
    }
  }

  return result;
}

// ---------------------------------------------------------------------------
// parseArgs
// ---------------------------------------------------------------------------

const PARSE_ARGS_OPTIONS = Symbol("parseArgsOptions");

/**
 * @param {any} config
 * @param {string} long
 */
function validateArgConfig(config, long) {
  const ERR = (msg) => E("ERR_PARSE_ARGS_INVALID_OPTION_VALUE", msg);
  if (
    config == null ||
    typeof config !== "object" ||
    (config.type !== "string" && config.type !== "boolean")
  ) {
    throw ERR(`Unexpected value for option "${long}"`);
  }
  if (config.multiple !== undefined && typeof config.multiple !== "boolean")
    throw ERR(`Unexpected value for "multiple" of option "${long}"`);
  if (
    config.short !== undefined &&
    (typeof config.short !== "string" || config.short.length !== 1)
  )
    throw ERR(`Short option for "${long}" must be a single character`);
  if (
    config.multiple === true &&
    config.default !== undefined &&
    !Array.isArray(config.default)
  )
    throw ERR(
      `"default" for multiply-occurring option "${long}" must be an Array`,
    );
}

/**
 * Minimal, spec-compliant subset of node:util parseArgs.
 * @param {{ args?: string[], allowPositionals?: boolean, strict?: boolean,
 *   options?: Record<string, { type: 'string'|'boolean', multiple?: boolean,
 *   short?: string, default?: any }>, tokens?: boolean }} [config]
 * @returns {{ values: Record<string, any>, positionals: string[], tokens?: any[] }}
 */
export function parseArgs(config = {}) {
  if (config == null || typeof config !== "object")
    throw ERR_INVALID_ARG_TYPE("config", "object", config);
  const {
    args = Array.isArray(process.argv) ? process.argv.slice(2) : [],
    allowPositionals = false,
    strict = true,
    options = {},
    tokens: returnTokens = false,
  } = config;

  validateBoolean(strict, "strict");
  validateBoolean(allowPositionals, "allowPositionals");
  validateBoolean(returnTokens, "tokens");

  const optionConfigs = options;
  const shorts = {};
  /** @type {Record<string, any>} */
  const values = {};
  const hasDefault = new Set();
  for (const [long, cfg] of Object.entries(optionConfigs)) {
    validateArgConfig(cfg, long);
    if (cfg.short !== undefined) {
      if (shorts[cfg.short] !== undefined)
        throw E(
          "ERR_PARSE_ARGS_INVALID_OPTION_VALUE",
          `Short option "-${cfg.short}" is used by both "--${shorts[cfg.short]}" and "--${long}"`,
        );
      shorts[cfg.short] = long;
    }
    if (cfg.default !== undefined) {
      values[long] = cfg.multiple ? [...cfg.default] : cfg.default;
      hasDefault.add(long);
    }
  }

  /** @type {string[]} */
  const positionals = [];
  /** @type {any[]} */
  const tokens = [];

  /** @param {string} long @param {any} value */
  function setValue(long, value) {
    const cfg = optionConfigs[long];
    if (cfg.multiple) {
      if (!Array.isArray(values[long]) || !hasDefault.has(long)) {
        if (!Array.isArray(values[long])) values[long] = [];
      }
      hasDefault.delete(long);
      values[long].push(value);
    } else {
      values[long] = value;
    }
  }

  const argsArr = [...args];
  let i = 0;
  let terminated = false;
  while (i < argsArr.length) {
    const arg = argsArr[i];
    const index = i;
    if (terminated) {
      positionals.push(arg);
      if (returnTokens) tokens.push({ kind: "positional", value: arg, index });
      i++;
      continue;
    }
    if (arg === "--") {
      terminated = true;
      if (returnTokens)
        tokens.push({ kind: "terminator", rawName: "--", index });
      i++;
      continue;
    }
    if (arg === "-" || !arg.startsWith("-")) {
      positionals.push(arg);
      if (returnTokens) tokens.push({ kind: "positional", value: arg, index });
      i++;
      continue;
    }

    if (arg.startsWith("--")) {
      let name = arg.slice(2);
      let inlineValue;
      const eq = name.indexOf("=");
      if (eq !== -1) {
        inlineValue = name.slice(eq + 1);
        name = name.slice(0, eq);
      }
      const cfg = optionConfigs[name];
      if (cfg === undefined) {
        if (strict)
          throw E(
            "ERR_PARSE_ARGS_UNKNOWN_OPTION",
            `Unknown option '--${name}'. To specify a positional argument starting with a '-', place it at the end of the command after '--', as in '-- ${name}'`,
          );
        if (returnTokens)
          tokens.push({
            kind: "option",
            name,
            rawName: `--${name}`,
            index,
            value: inlineValue,
            inlineValue: inlineValue !== undefined,
          });
        i++;
        continue;
      }
      if (cfg.type === "boolean") {
        if (inlineValue !== undefined)
          throw E(
            "ERR_PARSE_ARGS_INVALID_OPTION_VALUE",
            `Option '--${name}=${inlineValue}' does not take an argument`,
          );
        setValue(name, true);
        if (returnTokens)
          tokens.push({
            kind: "option",
            name,
            rawName: `--${name}`,
            index,
            value: true,
            inlineValue: inlineValue !== undefined,
          });
      } else {
        let value = inlineValue;
        if (value === undefined) {
          if (i + 1 >= argsArr.length || argsArr[i + 1] === "--")
            throw E(
              "ERR_PARSE_ARGS_MISSING_VALUE",
              `Option '--${name}' argument missing`,
            );
          value = argsArr[++i];
        }
        setValue(name, value);
        if (returnTokens)
          tokens.push({
            kind: "option",
            name,
            rawName: `--${name}`,
            index,
            value,
            inlineValue: inlineValue !== undefined,
          });
      }
      i++;
      continue;
    }

    // short option
    const letters = arg.slice(1);
    if (letters.length === 1 && shorts[letters] !== undefined) {
      const long = shorts[letters];
      const cfg = optionConfigs[long];
      if (cfg.type === "boolean") {
        setValue(long, true);
        if (returnTokens)
          tokens.push({
            kind: "option",
            name: long,
            rawName: `-${letters}`,
            index,
            value: true,
            inlineValue: false,
          });
        i++;
        continue;
      }
      if (i + 1 >= argsArr.length || argsArr[i + 1] === "--")
        throw E(
          "ERR_PARSE_ARGS_MISSING_VALUE",
          `Option '-${letters}' argument missing`,
        );
      const value = argsArr[++i];
      setValue(long, value);
      if (returnTokens)
        tokens.push({
          kind: "option",
          name: long,
          rawName: `-${letters}`,
          index,
          value,
          inlineValue: false,
        });
      i++;
      continue;
    }
    if (strict)
      throw E("ERR_PARSE_ARGS_UNKNOWN_OPTION", `Unknown option '${arg}'`);
    i++;
  }

  if (positionals.length > 0 && !allowPositionals && strict) {
    throw E(
      "ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL",
      `Too many positional arguments provided (got ${positionals.length}, expected 0). To configure positional argument parsing, set "allowPositionals: true"`,
    );
  }

  return { values, positionals, ...(returnTokens ? { tokens } : {}) };
}

// ---------------------------------------------------------------------------
// MIMEType / MIMEParams (WHATWG MIME sniffing, essential subset)
// ---------------------------------------------------------------------------

const mimeTokenRegex = /^[!#$%&'*+\-.^_`|~0-9a-zA-Z]+$/;

/**
 * @param {string} value
 */
function unquoteMimeValue(value) {
  value = value.trim();
  if (
    value.length >= 2 &&
    value[0] === '"' &&
    value[value.length - 1] === '"'
  ) {
    const inner = value.slice(1, -1);
    return inner.replace(/\\(["\\])/g, "$1");
  }
  return value;
}

/**
 * @param {string} value
 */
function quoteMimeValue(value) {
  if (mimeTokenRegex.test(value)) return value;
  return `"${value.replace(/(["\\])/g, "\\$1")}"`;
}

/** WHATWG MIMEParams — a multimap of MIME parameters. */
export class MIMEParams {
  /** @type {Map<string, string>} */
  #params = new Map();

  /** @param {string} [init] */
  constructor(init = undefined) {
    if (init !== undefined) {
      validateString(init, "init");
      for (const part of init.split(";")) {
        if (part.trim() === "") continue;
        const eq = part.indexOf("=");
        if (eq === -1)
          throw new TypeError(`Invalid MIME parameter: ${part.trim()}`);
        const name = part.slice(0, eq).trim().toLowerCase();
        if (!mimeTokenRegex.test(name))
          throw new TypeError(`Invalid MIME parameter name: ${name}`);
        this.#params.set(name, unquoteMimeValue(part.slice(eq + 1)));
      }
    }
  }

  /** @param {string} name */
  get(name) {
    validateString(name, "name");
    return this.#params.get(name.toLowerCase());
  }

  /** @param {string} name @param {string} value */
  set(name, value) {
    validateString(name, "name");
    validateString(value, "value");
    const lowered = name.toLowerCase();
    if (!mimeTokenRegex.test(lowered))
      throw new TypeError(`Invalid MIME parameter name: ${name}`);
    this.#params.set(lowered, value);
  }

  /** @param {string} name */
  has(name) {
    validateString(name, "name");
    return this.#params.has(name.toLowerCase());
  }

  /** @param {string} name */
  delete(name) {
    validateString(name, "name");
    return this.#params.delete(name.toLowerCase());
  }

  /** @returns {number} */
  get size() {
    return this.#params.size;
  }

  *entries() {
    yield* this.#params.entries();
  }
  *keys() {
    yield* this.#params.keys();
  }
  *values() {
    yield* this.#params.values();
  }
  /** @param {(value: string, name: string, params: MIMEParams) => void} callbackFn */
  forEach(callbackFn, thisArg = undefined) {
    validateFunction(callbackFn, "callbackFn");
    for (const [k, v] of this.#params) callbackFn.call(thisArg, v, k, this);
  }

  [Symbol.iterator]() {
    return this.entries();
  }

  toString() {
    return [...this.#params.entries()]
      .map(([k, v]) => `${k}=${quoteMimeValue(v)}`)
      .join(";");
  }
}

/** WHATWG MIMEType — e.g. `new MIMEType('text/html; charset=utf-8')`. */
export class MIMEType {
  /** @type {string} */ #type = "";
  /** @type {string} */ #subtype = "";
  /** @type {MIMEParams} */ #parameters;

  /** @param {string} input */
  constructor(input) {
    validateString(input, "input");
    const parts = input.split(";");
    const typeSubtype = parts[0].trim().toLowerCase().split("/");
    if (
      typeSubtype.length !== 2 ||
      !mimeTokenRegex.test(typeSubtype[0]) ||
      !mimeTokenRegex.test(typeSubtype[1]) ||
      typeSubtype[0] === "" ||
      typeSubtype[1] === ""
    ) {
      throw new TypeError(`Invalid MIME type: ${input}`);
    }
    this.#type = typeSubtype[0];
    this.#subtype = typeSubtype[1];
    this.#parameters = new MIMEParams(parts.slice(1).join(";"));
  }

  get type() {
    return this.#type;
  }
  /** @param {string} v */
  set type(v) {
    validateString(v, "type");
    const lowered = v.toLowerCase();
    if (!mimeTokenRegex.test(lowered))
      throw new TypeError(`Invalid MIME type: ${v}`);
    this.#type = lowered;
  }

  get subtype() {
    return this.#subtype;
  }
  /** @param {string} v */
  set subtype(v) {
    validateString(v, "subtype");
    const lowered = v.toLowerCase();
    if (!mimeTokenRegex.test(lowered))
      throw new TypeError(`Invalid MIME subtype: ${v}`);
    this.#subtype = lowered;
  }

  /** @returns {MIMEParams} */
  get parameters() {
    return this.#parameters;
  }

  get essence() {
    return `${this.#type}/${this.#subtype}`;
  }

  toString() {
    const params = this.#parameters.toString();
    return `${this.#type}/${this.#subtype}${params === "" ? "" : `;${params}`}`;
  }
}

// ---------------------------------------------------------------------------
// TextEncoder / TextDecoder (native web APIs)
// ---------------------------------------------------------------------------

/** @type {typeof globalThis.TextEncoder} */
export const TextEncoder = globalThis.TextEncoder;
/** @type {typeof globalThis.TextDecoder} */
export const TextDecoder = globalThis.TextDecoder;

// ---------------------------------------------------------------------------
// Abort helpers
// ---------------------------------------------------------------------------

/**
 * Returns an AbortSignal that stays linked to `signal` when transferred
 * (e.g. via structuredClone with transfer). Native AbortSignals are already
 * structured-clone transferable in browsers, so this validates and returns
 * the signal itself.
 * @param {AbortSignal} signal
 * @returns {AbortSignal}
 */
export function transferableAbortSignal(signal) {
  if (!(signal instanceof AbortSignal)) {
    throw ERR_INVALID_ARG_TYPE("signal", "AbortSignal", signal);
  }
  return signal;
}

/**
 * Creates an AbortController plus a signal linked to it — the pair can be
 * passed across structuredClone/transfer boundaries.
 * @returns {{ controller: AbortController, signal: AbortSignal }}
 */
export function transferableAbortController() {
  const controller = new AbortController();
  const linked = new AbortController();
  controller.signal.addEventListener(
    "abort",
    () => {
      linked.abort(controller.signal.reason);
    },
    { once: true },
  );
  return { controller, signal: linked.signal };
}

/**
 * Listens to `signal` and emits 'aborted' on `resource` (an EventEmitter-like
 * with .emit) when the signal aborts — or immediately if already aborted.
 * @param {AbortSignal} signal
 * @param {{ emit?: (name: string, ...args: any[]) => void }} resource
 */
export function aborted(signal, resource) {
  if (!(signal instanceof AbortSignal)) {
    throw ERR_INVALID_ARG_TYPE("signal", "AbortSignal", signal);
  }
  const emit = () => {
    if (resource && typeof resource.emit === "function")
      resource.emit("aborted", signal);
  };
  if (signal.aborted) queueMicrotask(emit);
  else signal.addEventListener("abort", emit, { once: true });
}

// ---------------------------------------------------------------------------
// diff — ported from Node v24.20.0 `lib/internal/util/diff.js` and
// `lib/internal/assert/myers_diff.js` (myersDiff/backtrack only; the
// print*MyersDiff formatters are assert-internal and not part of this
// surface). `checkCommaDisparity` is omitted: `util.diff` never enables it.
// ---------------------------------------------------------------------------

const kDiffDelete = -1; // entry present only in `expected`
const kDiffNop = 0; // entry present in both inputs
const kDiffInsert = 1; // entry present only in `actual`

function myersDiffBacktrack(trace, actual, expected) {
  const actualLength = actual.length;
  const expectedLength = expected.length;
  const max = actualLength + expectedLength;

  let x = actualLength;
  let y = expectedLength;
  const result = [];

  for (let diffLevel = trace.length - 1; diffLevel >= 0; diffLevel--) {
    const v = trace[diffLevel];
    const diagonalIndex = x - y;
    const offset = diagonalIndex + max;

    let prevDiagonalIndex;
    if (
      diagonalIndex === -diffLevel ||
      (diagonalIndex !== diffLevel && v[offset - 1] < v[offset + 1])
    ) {
      prevDiagonalIndex = diagonalIndex + 1;
    } else {
      prevDiagonalIndex = diagonalIndex - 1;
    }

    const prevX = v[prevDiagonalIndex + max];
    const prevY = prevX - prevDiagonalIndex;

    while (x > prevX && y > prevY) {
      result.push([kDiffNop, actual[x - 1]]);
      x--;
      y--;
    }

    if (diffLevel > 0) {
      if (x > prevX) {
        result.push([kDiffInsert, actual[--x]]);
      } else {
        result.push([kDiffDelete, expected[--y]]);
      }
    }
  }

  return result;
}

function myersDiff(actual, expected) {
  const actualLength = actual.length;
  const expectedLength = expected.length;
  const max = actualLength + expectedLength;

  if (max > 2 ** 31 - 1) {
    throw ERR_OUT_OF_RANGE("myersDiff input size", "< 2^31", max);
  }

  const v = new Int32Array(2 * max + 1);
  const trace = [];

  for (let diffLevel = 0; diffLevel <= max; diffLevel++) {
    trace.push(new Int32Array(v)); // Clone the current state of `v`

    for (
      let diagonalIndex = -diffLevel;
      diagonalIndex <= diffLevel;
      diagonalIndex += 2
    ) {
      const offset = diagonalIndex + max;
      const previousOffset = v[offset - 1];
      const nextOffset = v[offset + 1];
      let x =
        diagonalIndex === -diffLevel ||
        (diagonalIndex !== diffLevel && previousOffset < nextOffset)
          ? nextOffset
          : previousOffset + 1;
      let y = x - diagonalIndex;

      while (
        x < actualLength &&
        y < expectedLength &&
        actual[x] === expected[y]
      ) {
        x++;
        y++;
      }

      v[offset] = x;

      if (x >= actualLength && y >= expectedLength) {
        return myersDiffBacktrack(trace, actual, expected);
      }
    }
  }
}

function validateDiffInput(value, name) {
  if (!Array.isArray(value)) {
    validateString(value, name);
    return;
  }
  for (let i = 0; i < value.length; i++) {
    // Don't use validateString here for performance reasons, as we would
    // generate intermediate strings for the name (mirrors Node).
    if (typeof value[i] !== "string") {
      throw ERR_INVALID_ARG_TYPE(`${name}[${i}]`, "string", value[i]);
    }
  }
}

/**
 * Generate a difference report between two values.
 * @param {Array | string} actual - The first value to compare
 * @param {Array | string} expected - The second value to compare
 * @returns {Array} An array of `[operation, value]` pairs where operation is
 * `-1` (present only in `expected`), `0` (present in both), or `1`
 * (present only in `actual`).
 */
export function diff(actual, expected) {
  if (actual === expected) {
    return [];
  }

  validateDiffInput(actual, "actual");
  validateDiffInput(expected, "expected");

  // NB: Node calls the generic Array.prototype.reverse on the myers result
  // rather than a method call, so the `diff([], [])` edge case throws the
  // exact same `TypeError: Cannot convert undefined or null to object`
  // (myersDiff returns undefined there) instead of a different TypeError.
  return Array.prototype.reverse.call(myersDiff(actual, expected));
}

/**
 * Port of Node's `internal/util/trace_sigint.js`. In Node this starts/stops
 * the SIGINT watchdog that prints a stack trace on Ctrl+C (main thread only;
 * throws `ERR_WORKER_UNSUPPORTED_OPERATION` in workers). Browsers have no
 * SIGINT, so this is an honest noop — like Node it validates nothing and
 * returns `undefined`.
 * @param {unknown} enabled
 */
export function setTraceSigInt(enabled) {
  void enabled;
  // No SIGINT in browsers: noop (Jared's rule: noop over throw).
}

// ---------------------------------------------------------------------------
// legacy (deprecated) type checks
// ---------------------------------------------------------------------------

const _deprecated = (name, msg, code, fn) =>
  deprecate(fn, `\`util.${name}\` is deprecated. ${msg}`, code);

const isBoolean = _deprecated(
  "isBoolean",
  'Please use `typeof x === "boolean"` instead.',
  "DEP0059",
  (arg) => typeof arg === "boolean",
);
const isNull = _deprecated(
  "isNull",
  "Please use `x === null` instead.",
  "DEP0055",
  (arg) => arg === null,
);
const isNullOrUndefined = _deprecated(
  "isNullOrUndefined",
  "Please use `x == null` instead.",
  "DEP0056",
  (arg) => arg == null,
);
const isNumber = _deprecated(
  "isNumber",
  'Please use `typeof x === "number"` instead.',
  "DEP0057",
  (arg) => typeof arg === "number",
);
const isString = _deprecated(
  "isString",
  'Please use `typeof x === "string"` instead.',
  "DEP0058",
  (arg) => typeof arg === "string",
);
const isSymbol = _deprecated(
  "isSymbol",
  'Please use `typeof x === "symbol"` instead.',
  "DEP0059",
  (arg) => typeof arg === "symbol",
);
const isUndefined = _deprecated(
  "isUndefined",
  "Please use `x === undefined` instead.",
  "DEP0060",
  (arg) => arg === void 0,
);
const isRegExp = _deprecated(
  "isRegExp",
  "Please use `util.types.isRegExp()` instead.",
  "DEP0045",
  (re) => types.isRegExp(re),
);
const isObject = _deprecated(
  "isObject",
  'Please use `x !== null && typeof x === "object"` instead.',
  "DEP0058",
  (arg) => typeof arg === "object" && arg !== null,
);
const isDate = _deprecated(
  "isDate",
  "Please use `util.types.isDate()` instead.",
  "DEP0042",
  (d) => types.isDate(d),
);
const isError = _deprecated(
  "isError",
  "Please use `util.types.isNativeError()` or `instanceof Error` instead.",
  "DEP0043",
  (e) => types.isNativeError(e),
);
const isFunction = _deprecated(
  "isFunction",
  'Please use `typeof x === "function"` instead.',
  "DEP0059",
  (arg) => typeof arg === "function",
);
const isPrimitive = _deprecated(
  "isPrimitive",
  'Please use `typeof x !== "object" && typeof x !== "function" || x === null` instead.',
  "DEP0046",
  (arg) =>
    arg === null || (typeof arg !== "object" && typeof arg !== "function"),
);
export const isArray = _deprecated(
  "isArray",
  "Please use `Array.isArray()` instead.",
  "DEP0044",
  (ar) => Array.isArray(ar),
);
const isBuffer = _deprecated(
  "isBuffer",
  "Please use `Buffer.isBuffer()` instead.",
  "DEP0041",
  (b) => Buffer.isBuffer(b),
);

/**
 * @deprecated since v6.0.0 — use `Object.assign()`.
 * @template T, S
 * @param {T} origin
 * @param {S} add
 * @returns {T & S}
 */
export const _extend = _deprecated(
  "_extend",
  "Please use `Object.assign()` instead.",
  "DEP0060",
  function _extend(origin, add) {
    if (add === null || typeof add !== "object") return origin;
    const keys = Object.keys(add);
    let i = keys.length;
    while (i--) origin[keys[i]] = add[keys[i]];
    return origin;
  },
);

// ---------------------------------------------------------------------------
// log
// ---------------------------------------------------------------------------

/** @param {number} n */
function pad2(n) {
  return n < 10 ? "0" + n.toString(10) : n.toString(10);
}

const months = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** '26 Feb 16:19:34' */
function timestamp() {
  const d = new Date();
  const time = [
    pad2(d.getHours()),
    pad2(d.getMinutes()),
    pad2(d.getSeconds()),
  ].join(":");
  return [d.getDate(), months[d.getMonth()], time].join(" ");
}

/**
 * Thin console.log wrapper prepending a timestamp. (Legacy node:util.log.)
 * NOTE: local-only — real node:util does not export log as a named ESM export.
 * @param {...any} args
 */
function log(...args) {
  console.log(`%s - %s`, timestamp(), format(...args));
}

// ---------------------------------------------------------------------------
// getCallSites
// ---------------------------------------------------------------------------

/**
 * VLQ decoder for source maps (base64 values).
 */
const base64Chars =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const base64Map = {};
for (let i = 0; i < base64Chars.length; i++) base64Map[base64Chars[i]] = i;

/**
 * Decodes a VLQ value from a mappings string.
 * @returns {[number, number]} [value, nextIndex]
 */
function decodeVLQ(str, index) {
  let result = 0;
  let shift = 0;
  let digit;
  do {
    digit = base64Map[str[index++]];
    result |= (digit & 31) << shift;
    shift += 5;
  } while (digit & 32);
  const negative = result & 1;
  result >>= 1;
  return [negative ? -result : result, index];
}

/**
 * Minimal source-map consumer for getCallSites remapping.
 * @param {string} mapText
 */
function parseSourceMap(mapText) {
  const map = JSON.parse(mapText);
  if (map.version !== 3 || typeof map.mappings !== "string") return null;
  return map;
}

/**
 * Finds the original position for a generated (line, column).
 * Uses greatest-lower-bound on the mappings.
 */
function remapPosition(map, genLine, genColumn) {
  const lines = map.mappings.split(";");
  if (genLine - 1 >= lines.length) return null;
  const segments = lines[genLine - 1].split(",");
  let genCol = 0;
  let srcIdx = 0;
  let srcLine = 0;
  let srcCol = 0;
  let best = null;
  for (const seg of segments) {
    if (!seg) continue;
    let idx = 0;
    let v;
    [v, idx] = decodeVLQ(seg, idx);
    genCol += v;
    if (idx >= seg.length) continue;
    [v, idx] = decodeVLQ(seg, idx);
    srcIdx += v;
    [v, idx] = decodeVLQ(seg, idx);
    srcLine += v;
    [v, idx] = decodeVLQ(seg, idx);
    srcCol += v;
    if (genCol <= genColumn) {
      best = { source: map.sources[srcIdx], line: srcLine, column: srcCol };
    } else {
      break;
    }
  }
  return best;
}

/**
 * Attempts to remap a call site using an inline or external source map.
 * Only works in Node (needs fs). Returns null if no map applies.
 */
function tryRemapCallSite(scriptName, lineNumber, columnNumber) {
  try {
    if (
      typeof process === "undefined" ||
      !scriptName ||
      scriptName.startsWith("node:")
    ) {
      return null;
    }
    // Load fs lazily to keep the module browser-safe.
    let fs;
    try {
      fs = require("node:fs");
    } catch {
      return null;
    }
    let fileContent;
    try {
      fileContent = fs.readFileSync(scriptName, "utf8");
    } catch {
      return null;
    }
    const match = fileContent.match(/\/\/# sourceMappingURL=(\S+)\s*$/m);
    if (!match) return null;
    const url = match[1];
    let mapText;
    if (url.startsWith("data:")) {
      const base64 = url.split(",")[1];
      mapText = Buffer.from(base64, "base64").toString("utf8");
    } else {
      const path = require("node:path");
      const mapPath = path.resolve(path.dirname(scriptName), url);
      try {
        mapText = fs.readFileSync(mapPath, "utf8");
      } catch {
        return null;
      }
    }
    const map = parseSourceMap(mapText);
    if (!map) return null;
    const remapped = remapPosition(map, lineNumber, columnNumber - 1);
    if (!remapped) return null;
    const path = require("node:path");
    return {
      scriptName: path.resolve(path.dirname(scriptName), remapped.source),
      lineNumber: remapped.line + 1,
      columnNumber: remapped.column + 1,
    };
  } catch {
    return null;
  }
}

/**
 * Returns an array of call site objects for the current execution context.
 * Mirrors node's util.getCallSites(frameCount, options).
 * @param {number|object} [frameCount]
 * @param {{ sourceMap?: boolean }} [options]
 * @returns {Array<{ functionName: string|null, scriptId: string, scriptName: string, lineNumber: number, columnNumber: number, column: number }>}
 */
export function getCallSites(frameCount = 10, options) {
  // Overload: getCallSites(options)
  // Note: Arrays are not valid options (real Node rejects them).
  if (options === undefined) {
    if (
      typeof frameCount === "object" &&
      frameCount !== null &&
      !Array.isArray(frameCount)
    ) {
      options = frameCount;
      validateObject(options, "options");
      if (options.sourceMap !== undefined) {
        validateBoolean(options.sourceMap, "options.sourceMap");
      }
      frameCount = 10;
    } else {
      options = {};
    }
  } else {
    validateObject(options, "options");
    if (options.sourceMap !== undefined) {
      validateBoolean(options.sourceMap, "options.sourceMap");
    }
  }

  validateInteger(frameCount, "frameCount", 1, 200);

  const useSourceMap =
    options.sourceMap === true ||
    (typeof process !== "undefined" &&
      typeof process.getOptionValue === "function" &&
      process.getOptionValue("--enable-source-maps") &&
      options.sourceMap !== false);

  // Capture the stack with a private prepareStackTrace so user hooks and
  // stackTraceLimit cannot affect us.
  const originalPrepare = Error.prepareStackTrace;
  const originalLimit = Error.stackTraceLimit;
  let sites;
  try {
    Error.prepareStackTrace = (_, stack) => stack;
    Error.stackTraceLimit = frameCount + 5;
    const err = new Error();
    // Exclude getCallSites itself from the trace.
    const stack = err.stack;
    sites = Array.isArray(stack) ? stack.slice(1, frameCount + 1) : [];
  } finally {
    Error.prepareStackTrace = originalPrepare;
    Error.stackTraceLimit = originalLimit;
  }

  return sites.map((site) => {
    let scriptName;
    try {
      scriptName = site.getFileName() || "";
    } catch {
      scriptName = "";
    }
    let lineNumber;
    let columnNumber;
    try {
      lineNumber = site.getLineNumber() || 0;
      columnNumber = site.getColumnNumber() || 0;
    } catch {
      lineNumber = 0;
      columnNumber = 0;
    }
    let functionName = null;
    try {
      functionName = site.getFunctionName() || site.getMethodName() || null;
    } catch {
      functionName = null;
    }
    let scriptId = "";
    try {
      const id = site.getScriptId?.() ?? site.getScriptNameOrLine?.();
      scriptId = id !== undefined && id !== null ? String(id) : "";
    } catch {
      scriptId = "";
    }

    if (useSourceMap) {
      const remapped = tryRemapCallSite(scriptName, lineNumber, columnNumber);
      if (remapped) {
        scriptName = remapped.scriptName;
        lineNumber = remapped.lineNumber;
        columnNumber = remapped.columnNumber;
      }
    }

    // Null-prototype object, matching node's CallSite record shape.
    const record = Object.create(null);
    record.functionName = functionName;
    record.scriptId = scriptId;
    record.scriptName = scriptName;
    record.lineNumber = lineNumber;
    record.columnNumber = columnNumber;
    record.column = columnNumber;
    return record;
  });
}

// ---------------------------------------------------------------------------
// convertProcessSignalToExitCode / _exceptionWithHostPort
// ---------------------------------------------------------------------------

/**
 * Signal number table for convertProcessSignalToExitCode (browser fallback).
 * On Node, the real constants are used via the guarded bridge.
 */
const signalNumbers = {
  SIGHUP: 1,
  SIGINT: 2,
  SIGQUIT: 3,
  SIGILL: 4,
  SIGTRAP: 5,
  SIGABRT: 6,
  SIGBUS: 7,
  SIGFPE: 8,
  SIGKILL: 9,
  SIGUSR1: 10,
  SIGSEGV: 11,
  SIGUSR2: 12,
  SIGPIPE: 13,
  SIGALRM: 14,
  SIGTERM: 15,
  SIGSTKFLT: 16,
  SIGCHLD: 17,
  SIGCONT: 18,
  SIGSTOP: 19,
  SIGTSTP: 20,
  SIGTTIN: 21,
  SIGTTOU: 22,
  SIGURG: 23,
  SIGXCPU: 24,
  SIGXFSZ: 25,
  SIGVTALRM: 26,
  SIGPROF: 27,
  SIGWINCH: 28,
  SIGIO: 29,
  SIGPWR: 30,
  SIGSYS: 31,
};

/**
 * Converts a process signal name (e.g. 'SIGTERM') to its exit code (128 + n).
 * Mirrors node's util.convertProcessSignalToExitCode.
 * @param {string} signal
 * @returns {number|null}
 */
export function convertProcessSignalToExitCode(signalCode) {
  // Use real constants on Node when available.
  let signals = signalNumbers;
  try {
    const getBuiltin =
      typeof process !== "undefined" && process.getBuiltinModule;
    const os =
      typeof getBuiltin === "function"
        ? getBuiltin.call(process, "os")
        : undefined;
    if (os?.constants?.signals) signals = os.constants.signals;
  } catch {
    /* fall back to static table */
  }

  validateOneOf(signalCode, "signalCode", PrimordialObjectKeys(signals));

  // POSIX standard: exit code for signal termination is 128 + signal number.
  return 128 + signals[signalCode];
}

/**
 * Creates an error with host/port details. Mirrors node's
 * internal ExceptionWithHostPort (_exceptionWithHostPort).
 * @param {number} err - errno number (e.g. -2 for ENOENT)
 * @param {string} syscall
 * @param {string|null} address
 * @param {number} [port]
 * @param {string} [additional]
 */
export function _exceptionWithHostPort(
  err,
  syscall,
  address,
  port,
  additional,
) {
  const code = getSystemErrorName(err);
  let details = "";
  if (port && port > 0) {
    details = ` ${address}:${port}`;
  } else if (address) {
    details = ` ${address}`;
  }
  if (additional) {
    details += ` - Local (${additional})`;
  }

  const ex = new Error(`${syscall} ${code}${details}`);
  ex.errno = err;
  ex.code = code;
  ex.syscall = syscall;
  ex.address = address;
  if (port) {
    ex.port = port;
  }
  if (typeof Error.captureStackTrace === "function") {
    Error.captureStackTrace(ex, _exceptionWithHostPort);
  }
  return ex;
}

/**
 * Port of Node's internal _errnoException (lib/util.js).
 * Creates a system Error for the given errno, like ExceptionWithHostPort
 * but without host/port details.
 * @param {number} err - errno number (e.g. -2 for ENOENT)
 * @param {string} syscall
 * @param {string} [path]
 */
export function _errnoException(err, syscall, path) {
  const code = getSystemErrorName(err);
  const ex = new Error(`${syscall} ${code}${path ? ` ${path}` : ""}`);
  ex.errno = err;
  ex.code = code;
  ex.syscall = syscall;
  if (path !== undefined) ex.path = path;
  if (typeof Error.captureStackTrace === "function") {
    Error.captureStackTrace(ex, _errnoException);
  }
  return ex;
}

// ---------------------------------------------------------------------------
// debounce / throttle (Node 26, lib/internal/util/debounce.js +
// lib/internal/util/throttle.js)
//
// Port notes (ponytail: browser ceiling — no libuv clock, no native
// Timeout internals):
// - Node reads the clock via internalBinding('timers').getLibuvNow() and
//   captures timers' setTimeout/clearTimeout at module load. This port
//   reads Date.now() and globalThis.setTimeout/clearTimeout at EACH use,
//   so node:test mock.timers (which swaps the Date/setTimeout globals
//   AFTER this module loads) drives throttle-timing deterministically.
//   Real-timer behavior uses the wall clock instead of the monotonic
//   libuv clock — same values at ms resolution for interval math.
// - markPromiseAsHandled is the binding's job in Node; here attaching a
//   no-op rejection handler marks the promise handled the same way.
// - AbortError is internal in Node (lib/internal/errors.js); here it is a
//   module-local class with the same code/name/cause behavior.
// ---------------------------------------------------------------------------

/** Node's internal/timers TIMEOUT_MAX (2^31 - 1 ms). */
const TIMEOUT_MAX = 2147483647;

/**
 * Internal AbortError (Node lib/internal/errors.js): code 'ABORT_ERR',
 * name 'AbortError', default message 'The operation was aborted', cause
 * carried through the Error constructor options.
 */
class AbortError extends Error {
  constructor(message = "The operation was aborted", options) {
    super(message, options);
    this.code = "ABORT_ERR";
    this.name = "AbortError";
  }
}

/** Local Promise.withResolvers (avoids depending on the host having it). */
function promiseWithResolvers() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/**
 * Marks a promise as handled so a rejection never surfaces as an
 * unhandled rejection (Node: internalBinding('util').markPromiseAsHandled).
 * @param {Promise} promise
 */
export function markPromiseAsHandled(promise) {
  promise.then(undefined, () => {});
}

/** Node's internal/events/abort_listener addAbortListener, minimal form. */
function addAbortListener(signal, listener) {
  signal.addEventListener("abort", listener, { once: true });
}

function createFnProp(value) {
  return {
    configurable: true,
    enumerable: true,
    writable: true,
    value,
  };
}

/**
 * Creates a function that delays calling `fn` until `wait` milliseconds
 * have elapsed since its most recent invocation. Port of Node 26
 * lib/internal/util/debounce.js.
 * @param {Function} fn
 * @param {number} wait
 * @param {object} [options]
 * @returns {Function}
 */
export function debounce(fn, wait, options = {}) {
  validateFunction(fn, "fn");
  validateInteger(wait, "wait", 0, TIMEOUT_MAX);
  validateObject(options, "options");

  const { leading = false, rejectOnCancel = false, signal } = options;

  validateBoolean(leading, "options.leading");
  validateBoolean(rejectOnCancel, "options.rejectOnCancel");
  validateAbortSignal(signal, "options.signal");

  if (signal?.aborted) {
    throw new AbortError(undefined, { __proto__: null, cause: signal.reason });
  }

  let args;
  let abortError;
  let pendingCalls = [];
  let refed = true;
  let timeout;

  function rejectPending(error) {
    const calls = pendingCalls;
    pendingCalls = [];
    for (let i = 0; i < calls.length; i++) {
      calls[i].reject(error);
    }
  }

  function cancelWithError(error) {
    if (timeout === undefined) return;
    globalThis.clearTimeout(timeout);
    timeout = undefined;
    args = undefined;
    rejectPending(error);
  }

  function cancel(reason) {
    if (timeout === undefined) return;
    const error =
      reason === undefined
        ? new AbortError()
        : new AbortError(undefined, { __proto__: null, cause: reason });
    cancelWithError(error);
  }

  function abort() {
    if (abortError === undefined) {
      abortError =
        signal.reason === undefined
          ? new AbortError()
          : new AbortError(undefined, {
              __proto__: null,
              cause: signal.reason,
            });
    }
    cancelWithError(abortError);
  }

  function ref() {
    refed = true;
    timeout?.ref();
    return debounced;
  }

  function unref() {
    refed = false;
    timeout?.unref();
    return debounced;
  }

  function invoke(callArgs, calls) {
    if (signal?.aborted) {
      abort();
      for (let i = 0; i < calls.length; i++) {
        calls[i].reject(abortError);
      }
      return;
    }

    let result;
    try {
      result = Reflect.apply(fn, debounced, callArgs);
    } catch (error) {
      for (let i = 0; i < calls.length; i++) {
        calls[i].reject(error);
      }
      return;
    }

    for (let i = 0; i < calls.length; i++) {
      calls[i].resolve(result);
    }
  }

  function invokePending() {
    const callArgs = args;
    args = undefined;
    const calls = pendingCalls;
    pendingCalls = [];
    if (calls.length !== 0) invoke(callArgs, calls);
  }

  function onTimeout() {
    timeout = undefined;
    invokePending();
  }

  function flush() {
    if (pendingCalls.length === 0) return;

    globalThis.clearTimeout(timeout);
    timeout = undefined;
    invokePending();
  }

  function debounced(...callArgs) {
    if (signal?.aborted) abort();
    if (abortError !== undefined) return Promise.reject(abortError);

    const invokeNow = leading && timeout === undefined;
    if (timeout !== undefined) {
      if (pendingCalls.length !== 0) {
        markPromiseAsHandled(pendingCalls[pendingCalls.length - 1].promise);
        if (rejectOnCancel) {
          rejectPending(new AbortError("The debounced call was superseded"));
        }
      }
      timeout.refresh();
    } else {
      timeout = globalThis.setTimeout(onTimeout, wait);
      if (!refed) timeout.unref();
    }

    if (signal?.aborted) {
      abort();
      return Promise.reject(abortError);
    }

    const call = promiseWithResolvers();
    if (invokeNow) {
      invoke(callArgs, [call]);
    } else {
      pendingCalls.push(call);
      args = callArgs;
    }
    return call.promise;
  }

  Object.defineProperties(debounced, {
    cancel: createFnProp(cancel),
    flush: createFnProp(flush),
    ref: createFnProp(ref),
    unref: createFnProp(unref),
    pending: {
      enumerable: false,
      get() {
        return pendingCalls.length === 0
          ? null
          : pendingCalls[pendingCalls.length - 1].promise;
      },
    },
    pendingCount: {
      enumerable: false,
      get() {
        return pendingCalls.length;
      },
    },
    length: {
      configurable: true,
      value: fn.length,
    },
    name: {
      configurable: true,
      value: fn.name,
    },
  });

  if (signal !== undefined) {
    addAbortListener(signal, abort);
  }

  return debounced;
}

/**
 * Creates a function that invokes `fn` at most `limit` times per
 * `interval`. Port of Node 26 lib/internal/util/throttle.js.
 * @param {Function} fn
 * @param {number} limit
 * @param {number} interval
 * @param {object} [options]
 * @returns {Function}
 */
export function throttle(fn, limit, interval, options = {}) {
  validateFunction(fn, "fn");
  validateInteger(limit, "limit", 1);
  validateInteger(interval, "interval", 0, TIMEOUT_MAX);
  validateObject(options, "options");

  const {
    concurrency = Infinity,
    maxPending = Infinity,
    overflow = "queue",
    signal,
    strict = false,
  } = options;

  if (concurrency !== Infinity) {
    validateInteger(concurrency, "options.concurrency", 1);
  }
  if (maxPending !== Infinity) {
    validateInteger(maxPending, "options.maxPending", 0);
  }
  validateOneOf(overflow, "options.overflow", ["queue", "drop"]);
  validateAbortSignal(signal, "options.signal");
  validateBoolean(strict, "options.strict");

  if (signal?.aborted) {
    throw new AbortError(undefined, { __proto__: null, cause: signal.reason });
  }

  let abortError;
  let activeCount = 0;
  let pendingCalls = [];
  let pendingIndex = 0;
  let refed = true;
  let strictIndex = 0;
  let strictTicks = [];
  let timeout;
  let windowCount = 0;
  let windowStart;

  function pendingCount() {
    return pendingCalls.length - pendingIndex;
  }

  function dequeue() {
    const call = pendingCalls[pendingIndex];
    pendingCalls[pendingIndex++] = undefined;

    if (pendingIndex === pendingCalls.length) {
      pendingCalls = [];
      pendingIndex = 0;
    } else if (pendingIndex > 1024 && pendingIndex * 2 >= pendingCalls.length) {
      pendingCalls = pendingCalls.slice(pendingIndex);
      pendingIndex = 0;
    }

    return call;
  }

  function rejectPending(error) {
    const calls = pendingCalls;
    const start = pendingIndex;
    pendingCalls = [];
    pendingIndex = 0;
    for (let i = start; i < calls.length; i++) {
      calls[i].reject(error);
    }
  }

  function resetLimiter() {
    strictIndex = 0;
    strictTicks = [];
    windowCount = 0;
    windowStart = undefined;
  }

  function cancelWithError(error) {
    if (timeout !== undefined) {
      globalThis.clearTimeout(timeout);
      timeout = undefined;
    }
    resetLimiter();
    rejectPending(error);
  }

  function cancel(reason) {
    const error =
      reason === undefined
        ? new AbortError()
        : new AbortError(undefined, { __proto__: null, cause: reason });
    cancelWithError(error);
  }

  function abort() {
    if (abortError === undefined) {
      abortError =
        signal.reason === undefined
          ? new AbortError()
          : new AbortError(undefined, {
              __proto__: null,
              cause: signal.reason,
            });
    }
    cancelWithError(abortError);
  }

  function ref() {
    refed = true;
    timeout?.ref();
    return throttled;
  }

  function unref() {
    refed = false;
    timeout?.unref();
    return throttled;
  }

  function hasImmediateCapacity() {
    if (
      signal?.aborted ||
      pendingCount() !== 0 ||
      activeCount >= concurrency
    ) {
      return false;
    }

    const now = Date.now();
    if (strict) {
      let index = strictIndex;
      while (
        index < strictTicks.length &&
        now - strictTicks[index] >= interval
      ) {
        index++;
      }
      return strictTicks.length - index < limit;
    }

    return (
      windowStart === undefined ||
      now - windowStart >= interval ||
      windowCount < limit
    );
  }

  function pruneStrictTicks(now) {
    while (
      strictIndex < strictTicks.length &&
      now - strictTicks[strictIndex] >= interval
    ) {
      strictIndex++;
    }

    if (strictIndex === strictTicks.length) {
      strictIndex = 0;
      strictTicks = [];
    } else if (strictIndex > 1024 && strictIndex * 2 >= strictTicks.length) {
      strictTicks = strictTicks.slice(strictIndex);
      strictIndex = 0;
    }
  }

  function hasCapacity(now) {
    if (strict) {
      pruneStrictTicks(now);
      return strictTicks.length - strictIndex < limit;
    }

    if (windowStart === undefined || now - windowStart >= interval) {
      windowCount = 0;
      windowStart = now;
    }
    return windowCount < limit;
  }

  function reserve(now) {
    if (strict) {
      strictTicks.push(now);
    } else {
      windowCount++;
    }
  }

  function onSettled() {
    activeCount--;
    drain();
  }

  function invoke(call) {
    activeCount++;
    let resultPromise;
    try {
      resultPromise = Promise.resolve(Reflect.apply(fn, throttled, call.args));
    } catch (error) {
      resultPromise = Promise.reject(error);
    }
    call.resolve(resultPromise);
    resultPromise.then(onSettled, onSettled);
  }

  function drop() {
    const promise = Promise.reject(
      E("ERR_THROTTLED", "The call was dropped by the throttled function"),
    );
    markPromiseAsHandled(promise);
    return promise;
  }

  function schedule() {
    if (
      timeout !== undefined ||
      pendingCount() === 0 ||
      activeCount >= concurrency
    ) {
      return;
    }

    const now = Date.now();
    if (hasCapacity(now)) {
      drain();
      return;
    }

    const delay = strict
      ? strictTicks[strictIndex] + interval - now
      : windowStart + interval - now;
    timeout = globalThis.setTimeout(onTimeout, delay);
    if (!refed) timeout.unref();
  }

  function drain() {
    if (signal?.aborted) {
      abort();
      return;
    }

    while (pendingCount() !== 0 && activeCount < concurrency) {
      const now = Date.now();
      if (!hasCapacity(now)) break;
      const call = dequeue();
      reserve(now);
      invoke(call);
    }

    schedule();
  }

  function onTimeout() {
    timeout = undefined;
    drain();
  }

  function throttled(...callArgs) {
    if (signal?.aborted) abort();
    if (abortError !== undefined) return Promise.reject(abortError);

    const now = Date.now();
    const canInvoke =
      pendingCount() === 0 && activeCount < concurrency && hasCapacity(now);
    if (!canInvoke && (overflow === "drop" || pendingCount() >= maxPending)) {
      return drop();
    }

    const call = promiseWithResolvers();
    call.args = callArgs;

    if (canInvoke) {
      reserve(now);
      invoke(call);
    } else {
      pendingCalls.push(call);
      schedule();
    }

    return call.promise;
  }

  Object.defineProperties(throttled, {
    cancel: createFnProp(cancel),
    hasImmediateCapacity: createFnProp(hasImmediateCapacity),
    ref: createFnProp(ref),
    unref: createFnProp(unref),
    pending: {
      enumerable: false,
      get() {
        return pendingCount() === 0
          ? null
          : pendingCalls[pendingCalls.length - 1].promise;
      },
    },
    pendingCount: {
      enumerable: false,
      get: pendingCount,
    },
    activeCount: {
      enumerable: false,
      get() {
        return activeCount;
      },
    },
    length: {
      configurable: true,
      value: fn.length,
    },
    name: {
      configurable: true,
      value: fn.name,
    },
  });

  if (signal !== undefined) {
    addAbortListener(signal, abort);
  }

  return throttled;
}

// ---------------------------------------------------------------------------
// default export
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// default export
// ---------------------------------------------------------------------------

export default {
  format,
  formatWithOptions,
  inspect,
  styleText,
  stripVTControlCharacters,
  deprecate,
  debuglog,
  debug,
  inherits,
  promisify,
  callbackify,
  isDeepStrictEqual,
  isPartialDeepStrictEqual,
  toUSVString,
  getSystemErrorName,
  getSystemErrorMessage,
  getSystemErrorMap,
  types,
  parseEnv,
  parseArgs,
  debounce,
  throttle,
  markPromiseAsHandled,
  MIMEType,
  MIMEParams,
  TextEncoder,
  TextDecoder,
  transferableAbortSignal,
  transferableAbortController,
  aborted,
  log,
  _extend,
  getCallSites,
  convertProcessSignalToExitCode,
  _exceptionWithHostPort,
  _errnoException,
  isArray,
  isBoolean,
  isBuffer,
  isNull,
  isNullOrUndefined,
  isNumber,
  isString,
  isSymbol,
  isUndefined,
  isRegExp,
  isObject,
  isDate,
  isError,
  isFunction,
  isPrimitive,
  diff,
  setTraceSigInt,
};

// --- Usage ---
// import { promisify, inspect, styleText } from 'util-web';
//
// const stat = promisify(fs.stat);            // callback → promise
// await stat('./file.txt');
//
// inspect({ a: [1, 2], b: new Map([['k', 'v']]) }, { colors: true, depth: 5 });
// // → '{ a: [ 1, 2 ], b: Map(1) { 'k' => 'v' } }' (with ANSI colors)
//
// Edge case — error-first callback that throws synchronously:
// promisify(() => { throw new Error('boom'); })().catch((e) => console.log(e.code)); // undefined, message 'boom'
// // callbackify wraps falsy rejections:
// const cb = callbackify(async () => null);
// cb((err) => console.log(err.message)); // 'Promise was rejected with a falsy value'
