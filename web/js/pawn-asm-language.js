export function createPawnAsmParser(config, parserConfig) {
  const indentUnit = config.indentUnit,
    statementIndentUnit = parserConfig.statementIndentUnit || indentUnit,
    dontAlignCalls = parserConfig.dontAlignCalls,
    keywords = parserConfig.keywords || {},
    builtin = parserConfig.builtin || {},
    blockKeywords = parserConfig.blockKeywords || {},
    atoms = parserConfig.atoms || {},
    hooks = parserConfig.hooks || {},
    multiLineStrings = parserConfig.multiLineStrings;
  const isOperatorChar = /[+\-*&%=<>!?|/]/;

  let curPunc;

  function tokenBase(stream, state) {
    const ch = stream.next();
    if (hooks[ch]) {
      const result = hooks[ch](stream, state);
      if (result !== false) return result;
    }
    if (ch == '"' || ch == "'") {
      state.tokenize = tokenString(ch);
      return state.tokenize(stream, state);
    }
    if (/[[\]{}(),;:.]/.test(ch)) {
      curPunc = ch;
      return null;
    }
    if (/\d/.test(ch)) {
      stream.eatWhile(/[\w.]/);
      return 'number';
    }
    if (ch == '/') {
      if (stream.eat('*')) {
        state.tokenize = tokenComment;
        return tokenComment(stream, state);
      }
      if (stream.eat('/')) {
        stream.skipToEnd();
        return 'comment';
      }
    }
    if (isOperatorChar.test(ch)) {
      stream.eatWhile(isOperatorChar);
      return 'operator';
    }
    stream.eatWhile(/[\w$_.]/);
    const cur = stream.current();
    if (Object.prototype.propertyIsEnumerable.call(keywords, cur)) {
      if (Object.prototype.propertyIsEnumerable.call(blockKeywords, cur))
        curPunc = 'newstatement';
      return 'keyword';
    }
    if (Object.prototype.propertyIsEnumerable.call(builtin, cur)) {
      if (Object.prototype.propertyIsEnumerable.call(blockKeywords, cur))
        curPunc = 'newstatement';
      return 'builtin';
    }
    if (Object.prototype.propertyIsEnumerable.call(atoms, cur)) return 'atom';
    if (/[0-9a-f]/i.test(ch)) {
      stream.eatWhile(/[\w.]/);
      return 'number';
    }
    return 'variable';
  }

  function tokenString(quote) {
    return function (stream, state) {
      let escaped = false,
        next,
        end = false;
      while ((next = stream.next()) != null) {
        if (next == quote && !escaped) {
          end = true;
          break;
        }
        escaped = !escaped && next == '\\';
      }
      if (end || !(escaped || multiLineStrings)) state.tokenize = null;
      return 'string';
    };
  }

  function tokenComment(stream, state) {
    let maybeEnd = false;
    for (let ch = stream.next(); ch; ch = stream.next()) {
      if (ch == '/' && maybeEnd) {
        state.tokenize = null;
        break;
      }
      maybeEnd = ch == '*';
    }
    return 'comment';
  }

  function Context(indented, column, type, align, prev) {
    this.indented = indented;
    this.column = column;
    this.type = type;
    this.align = align;
    this.prev = prev;
  }
  function pushContext(state, col, type) {
    let indent = state.indented;
    if (state.context && state.context.type == 'statement')
      indent = state.context.indented;
    return (state.context = new Context(
      indent,
      col,
      type,
      null,
      state.context,
    ));
  }
  function popContext(state) {
    const t = state.context.type;
    if (t == ')' || t == ']' || t == '}')
      state.indented = state.context.indented;
    return (state.context = state.context.prev);
  }

  return {
    startState: function (basecolumn) {
      return {
        tokenize: null,
        context: new Context((basecolumn || 0) - indentUnit, 0, 'top', false),
        indented: 0,
        startOfLine: true,
      };
    },

    token: function (stream, state) {
      let ctx = state.context;
      if (stream.sol()) {
        if (ctx.align == null) ctx.align = false;
        state.indented = stream.indentation();
        state.startOfLine = true;
      }
      if (stream.eatSpace()) return null;
      curPunc = null;
      const style = (state.tokenize || tokenBase)(stream, state);
      if (style == 'comment' || style == 'meta') return style;
      if (ctx.align == null) ctx.align = true;

      if (
        (curPunc == ';' || curPunc == ':' || curPunc == ',') &&
        ctx.type == 'statement'
      )
        popContext(state);
      else if (curPunc == '{') pushContext(state, stream.column(), '}');
      else if (curPunc == '[') pushContext(state, stream.column(), ']');
      else if (curPunc == '(') pushContext(state, stream.column(), ')');
      else if (curPunc == '}') {
        while (ctx.type == 'statement') ctx = popContext(state);
        if (ctx.type == '}') ctx = popContext(state);
        while (ctx.type == 'statement') ctx = popContext(state);
      } else if (curPunc == ctx.type) popContext(state);
      state.startOfLine = false;
      return style;
    },

    indent: function (state, textAfter) {
      if (state.tokenize != tokenBase && state.tokenize != null) return null;
      let ctx = state.context;
      const firstChar = textAfter && textAfter.charAt(0);
      if (ctx.type == 'statement' && firstChar == '}') ctx = ctx.prev;
      const closing = firstChar == ctx.type;
      if (ctx.type == 'statement')
        return ctx.indented + (firstChar == '{' ? 0 : statementIndentUnit);
      else if (ctx.align && (!dontAlignCalls || ctx.type != ')'))
        return ctx.column + (closing ? 0 : 1);
      else if (ctx.type == ')' && !closing)
        return ctx.indented + statementIndentUnit;
      else return ctx.indented + (closing ? 0 : indentUnit);
    },
  };
}

function words(str) {
  const obj = {},
    words = str.split(' ');
  for (let i = 0; i < words.length; ++i) obj[words[i]] = true;
  return obj;
}

function commentHook(stream, state) {
  stream.skipToEnd();
  state.tokenize = null;
  return 'comment';
}

export const pawnAsmConfig = {
  name: 'pawn-asm',
  atoms: words(
    'load.pri load.alt load.s.pri load.s.alt lref.pri ' +
      'lref.alt lref.s.pri lref.s.alt load.i lodb.i const.pri ' +
      'const.alt addr.pri addr.alt stor.pri stor.alt ' +
      'stor.s.pri stor.s.alt sref.pri sref.alt sref.s.pri ' +
      'sref.s.alt stor.i strb.i lidx lidx.b idxaddr idxaddr.b ' +
      'align.pri align.alt lctrl sctrl move.pri move.alt xchg ' +
      'push.pri push.alt pick push.c push push.s pop.pri ' +
      'pop.alt stack heap proc ret retn call call.pri jump ' +
      'jrel jzer jnz jeq jneq jless jleq jgrtr jgeq jsless ' +
      'jsleq jsgrtr jsgeq shl shr sshr shl.c.pri shl.c.alt ' +
      'shr.c.pri shr.c.alt smul sdiv sdiv.alt umul udiv ' +
      'udiv.alt add sub sub.alt and or xor not neg invert ' +
      'add.c smul.c zero.pri zero.alt zero zero.s sign.pri ' +
      'sign.alt eq neq less leq grtr geq sless sleq sgrtr ' +
      'sgeq eq.c.pri eq.c.alt inc.pri inc.alt inc inc.s inc.i ' +
      'dec.pri dec.alt dec dec.s dec.i movs cmps fill halt ' +
      'bounds sysreq.pri sysreq.c jump.pri switch casetbl ' +
      'swap.pri swap.alt push.adr nop sysreq.n symtag break ' +
      'push2.c push2 push2.s push2.adr push3.c push3 push3.s ' +
      'push3.adr push4.c push4 push4.s',
  ),
  blockKeywords: words(''),
  keywords: words('CODE DATA dump STKSIZE'),
  hooks: { ';': commentHook },
};
