package ai.xoft.voice.core

/** Minimal JSON reader/writer so the protocol core has no dependencies and runs on both Android and a plain JVM. */
object Json {
    fun parseObject(text: String): Map<String, Any?> {
        val p = Parser(text)
        val v = p.value(0)
        p.skipWs()
        require(p.i == text.length) { "Unexpected data after JSON value" }
        @Suppress("UNCHECKED_CAST")
        return (v as? Map<String, Any?>) ?: throw IllegalArgumentException("JSON value is not an object")
    }

    fun quote(s: String): String {
        val sb = StringBuilder("\"")
        for (c in s) when {
            c == '"' -> sb.append("\\\"")
            c == '\\' -> sb.append("\\\\")
            c == '\n' -> sb.append("\\n")
            c == '\r' -> sb.append("\\r")
            c == '\t' -> sb.append("\\t")
            c < ' ' -> sb.append("\\u%04x".format(c.code))
            else -> sb.append(c)
        }
        return sb.append('"').toString()
    }

    fun obj(vararg pairs: Pair<String, Any?>): String = pairs.joinToString(",", "{", "}") { (k, v) ->
        quote(k) + ":" + when (v) {
            null -> "null"
            is String -> quote(v)
            is Boolean, is Int, is Long -> v.toString()
            is Double -> if (v.isNaN() || v.isInfinite()) "null" else v.toString()
            else -> throw IllegalArgumentException("Unsupported JSON value type: ${v::class.simpleName}")
        }
    }

    private class Parser(val s: String) {
        var i = 0
        fun skipWs() { while (i < s.length && s[i].isWhitespace()) i++ }
        fun fail(msg: String): Nothing = throw IllegalArgumentException("$msg at position $i")

        fun value(depth: Int): Any? {
            if (depth > 20) fail("JSON nested too deeply")
            skipWs()
            if (i >= s.length) fail("Unexpected end of JSON")
            return when (val c = s[i]) {
                '{' -> obj(depth)
                '[' -> arr(depth)
                '"' -> str()
                't' -> lit("true", true)
                'f' -> lit("false", false)
                'n' -> lit("null", null)
                else -> if (c == '-' || c.isDigit()) num() else fail("Unexpected character '$c'")
            }
        }

        fun lit(word: String, v: Any?): Any? { if (!s.startsWith(word, i)) fail("Invalid literal"); i += word.length; return v }

        fun obj(depth: Int): Map<String, Any?> {
            val m = LinkedHashMap<String, Any?>(); i++; skipWs()
            if (i < s.length && s[i] == '}') { i++; return m }
            while (true) {
                skipWs(); if (i >= s.length || s[i] != '"') fail("Expected a string key")
                val k = str(); skipWs()
                if (i >= s.length || s[i] != ':') fail("Expected ':'"); i++
                m[k] = value(depth + 1); skipWs()
                if (i >= s.length) fail("Unterminated object")
                when (s[i++]) { ',' -> continue; '}' -> return m; else -> fail("Expected ',' or '}'") }
            }
        }

        fun arr(depth: Int): List<Any?> {
            val l = ArrayList<Any?>(); i++; skipWs()
            if (i < s.length && s[i] == ']') { i++; return l }
            while (true) {
                l.add(value(depth + 1)); skipWs()
                if (i >= s.length) fail("Unterminated array")
                when (s[i++]) { ',' -> continue; ']' -> return l; else -> fail("Expected ',' or ']'") }
            }
        }

        fun str(): String {
            val sb = StringBuilder(); i++
            while (true) {
                if (i >= s.length) fail("Unterminated string")
                val c = s[i++]
                when {
                    c == '"' -> return sb.toString()
                    c == '\\' -> {
                        if (i >= s.length) fail("Bad escape")
                        when (val e = s[i++]) {
                            '"', '\\', '/' -> sb.append(e)
                            'n' -> sb.append('\n'); 'r' -> sb.append('\r'); 't' -> sb.append('\t')
                            'b' -> sb.append('\b'); 'f' -> sb.append('\u000c')
                            'u' -> { if (i + 4 > s.length) fail("Bad unicode escape"); sb.append(s.substring(i, i + 4).toInt(16).toChar()); i += 4 }
                            else -> fail("Bad escape '\\$e'")
                        }
                    }
                    c < ' ' -> fail("Control character in string")
                    else -> sb.append(c)
                }
            }
        }

        fun num(): Any {
            val st = i
            if (s[i] == '-') i++
            while (i < s.length && (s[i].isDigit() || s[i] in ".eE+-")) i++
            val t = s.substring(st, i)
            return t.toLongOrNull() ?: t.toDoubleOrNull() ?: fail("Bad number '$t'")
        }
    }
}
