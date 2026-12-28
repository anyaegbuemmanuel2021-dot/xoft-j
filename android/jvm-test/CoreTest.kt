import ai.xoft.voice.core.*
import java.util.Collections
import kotlin.math.PI
import kotlin.math.sin
import kotlin.system.exitProcess

/** Integration + unit checks for the protocol core. Usage: CoreTest <ws-url> <device-token> <scenario>  (scenario "unit" needs no server). */
private var failures = 0
private fun pass(name: String) = println("PASS $name")
private fun fail(name: String, why: String) { failures++; println("FAIL $name: $why") }
private fun check(name: String, ok: Boolean, why: () -> String = { "condition false" }) = if (ok) pass(name) else fail(name, why())

class Probe : VoiceClient.Callbacks {
    val events = Collections.synchronizedList(ArrayList<Event>())
    val statuses = Collections.synchronizedList(ArrayList<VoiceClient.Status>())
    val spoken = Collections.synchronizedList(ArrayList<String>())
    val spokenQueue = Collections.synchronizedList(ArrayList<Boolean>())
    val played = Collections.synchronizedList(ArrayList<Pair<String, ByteArray>>())
    @Volatile var stops = 0
    @Volatile var closedReason: String? = null
    @Volatile var closedFatal = false
    override fun onStatus(status: VoiceClient.Status) { statuses.add(status) }
    override fun onEvent(event: Event) { events.add(event) }
    override fun onSpeakLocally(text: String, language: String, speed: Double, queue: Boolean) { spoken.add(text); spokenQueue.add(queue) }
    override fun onPlayAudio(mime: String, bytes: ByteArray) { played.add(mime to bytes) }
    override fun onStopSpeaking() { stops++ }
    override fun onClosed(reason: String, fatal: Boolean) { closedReason = reason; closedFatal = fatal }
    fun waitFor(ms: Long = 8000, cond: () -> Boolean): Boolean { val end = System.currentTimeMillis() + ms; while (System.currentTimeMillis() < end) { if (cond()) return true; Thread.sleep(20) }; return cond() }
    inline fun <reified T : Event> find(from: Int = 0): T? = synchronized(events) { events.drop(from).filterIsInstance<T>().firstOrNull() }
    fun mark() = events.size
}

fun tone(hz: Int, ms: Int, amp: Double = 0.3): ByteArray { val n = 16000 * ms / 1000; val b = ByteArray(n * 2); for (i in 0 until n) { val v = (sin(2 * PI * hz * i / 16000) * amp * 32767).toInt(); b[i * 2] = (v and 0xff).toByte(); b[i * 2 + 1] = ((v shr 8) and 0xff).toByte() }; return b }
fun quiet(ms: Int): ByteArray { val n = 16000 * ms / 1000; val b = ByteArray(n * 2); var seed = 7L; for (i in 0 until n) { seed = (seed * 1103515245 + 12345) and 0x7fffffff; val v = (((seed.toDouble() / 0x7fffffff) - 0.5) * 2 * 0.003 * 32767).toInt(); b[i * 2] = (v and 0xff).toByte(); b[i * 2 + 1] = ((v shr 8) and 0xff).toByte() }; return b }
fun say(c: VoiceClient, hz: Int) { val pcm = quiet(300) + tone(hz, 900) + quiet(1000); val chunker = FrameChunker(FrameChunker.frameBytes(16000)); chunker.feed(pcm, pcm.size) { c.sendPcm(it) } }

fun unit() {
    val j = Json.parseObject("""{"a":"x\ny\u00e9\"","n":-12,"d":1.5e2,"t":true,"z":null,"o":{"k":[1,"two",false]}}""")
    check("json parses escapes, numbers, nesting", j["a"] == "x\nyé\"" && j["n"] == -12L && j["d"] == 150.0 && j["t"] == true && j["z"] == null && ((j["o"] as Map<*, *>)["k"] as List<*>).size == 3)
    for (bad in listOf("", "{", "[1]", "{\"a\":}", "{\"a\":1,}", "{\"a\" 1}", "{\"a\":\"\u0001\"}", "{\"a\":1} x", "{" .repeat(30))) { var threw = false; try { Json.parseObject(bad) } catch (e: IllegalArgumentException) { threw = true }; check("json rejects ${bad.take(12).replace("\u0001", "^A")}", threw) }
    val enc = Json.obj("type" to "text", "text" to "line1\nsay \"hi\"\t\u0001", "n" to 3, "ok" to true, "none" to null)
    val back = Json.parseObject(enc); check("json encode round-trips", back["text"] == "line1\nsay \"hi\"\t\u0001" && back["n"] == 3L && back["ok"] == true && back["none"] == null)
    check("event: ready", Event.parse("""{"type":"ready","sessionId":"v_1","sampleRate":16000,"wake":true,"language":"pcm","stt":true,"tts":false}""") == Event.Ready("v_1", 16000, true, "pcm", true, false))
    check("event: reply defaults", Event.parse("""{"type":"reply","text":"hi"}""") == Event.Reply("hi", null, null, 1.0))
    check("event: unknown type is kept, garbage is an Error", Event.parse("""{"type":"future"}""") == Event.Unknown("future") && Event.parse("not json") is Event.Error && Event.parse("{}") is Event.Error && Event.parse("[]") is Event.Error)
    val ch = FrameChunker(640); val out = ArrayList<Int>(); ch.feed(ByteArray(1000), 1000) { out.add(it.size) }; ch.feed(ByteArray(300), 300) { out.add(it.size) }; ch.feed(ByteArray(10), 0) { out.add(-1) }
    check("frame chunker emits exact frames and keeps the remainder", out == listOf(640, 640) && ch.pending() == 20 && FrameChunker.frameBytes(16000) == 640 && FrameChunker.frameBytes(8000, 40) == 640)
    var bad = false; try { FrameChunker(3) } catch (e: IllegalArgumentException) { bad = true }; check("frame chunker rejects odd sizes", bad)
    check("server address parsing: https default, ws only for local test hosts, junk rejected",
        VoiceUrl.parse("xoft.example.com").url == "wss://xoft.example.com/ws/voice" && VoiceUrl.parse(" https://x.io:8443/ ").url == "wss://x.io:8443/ws/voice" &&
        VoiceUrl.parse("http://10.0.2.2:3000").url == "ws://10.0.2.2:3000/ws/voice" && VoiceUrl.parse("http://localhost").url == "ws://localhost/ws/voice" &&
        VoiceUrl.parse("http://192.168.1.5:3000").url == null && VoiceUrl.parse("ftp://x").url == null && VoiceUrl.parse("  ").error != null && VoiceUrl.parse("https://").url == null && VoiceUrl.parse("http://evil.com").error!!.contains("https"))
    run {
        fun feedAll(g: LocalGate, pcm: ByteArray): Int { var sent = 0; val ch = FrameChunker(640); ch.feed(pcm, pcm.size) { f -> g.feed(f) { sent += it.size } }; return sent }
        val speech = quiet(3000) + tone(440, 900) + quiet(3000)
        val sent = feedAll(LocalGate(), speech)
        check("gate sends only the speech (plus pre-roll and hang-over), not the silence", sent in 900 * 32..(900 + 300 + 1000) * 32 && sent < speech.size * 0.35) { "sent $sent of ${speech.size}" }
        check("gate stays shut for background hiss and for a 40 ms click", feedAll(LocalGate(), quiet(4000)) == 0 && feedAll(LocalGate(), quiet(500) + tone(440, 40) + quiet(2000)) == 0)
        val g = LocalGate(); var first: ByteArray? = null; val pcm = quiet(600) + tone(440, 600) + quiet(1500); val ch = FrameChunker(640); var started = false
        ch.feed(pcm, pcm.size) { f -> g.feed(f) { if (first == null) first = it; started = true } }
        check("gate opens with a pre-roll, so the first syllable is not clipped", started && first != null && rms16(first!!) < 0.02 && g.isOpen.not())
    }
    check("event: streaming events parse", Event.parse("""{"type":"reply_delta","text":"Hel"}""") == Event.ReplyDelta("Hel") && Event.parse("""{"type":"sentence","text":"Hi.","index":2}""") == Event.Sentence("Hi.", 2))
    run {
        val p2 = Probe(); val f2 = object : Transport { val sent = ArrayList<String>(); lateinit var h: TransportHandler
            override fun open(url: String, headers: Map<String, String>, handler: TransportHandler) { h = handler }
            override fun sendText(text: String): Boolean { sent.add(text); return true }; override fun sendBinary(bytes: ByteArray): Boolean = true; override fun close(code: Int, reason: String) {} }
        val c2 = VoiceClient(f2, p2, VoiceClient.Config(streaming = true)); c2.connect("wss://h/ws/voice", "t"); f2.h.onOpen()
        check("streaming flag is sent in the start message", Json.parseObject(f2.sent[0])["streaming"] == true)
        f2.h.onText("""{"type":"ready","sessionId":"s","sampleRate":16000,"wake":false,"language":"en","stt":true,"tts":false}""")
        for ((i, t) in listOf("One.", "Two.", "Three.").withIndex()) f2.h.onText(Json.obj("type" to "sentence", "text" to t, "index" to i))
        f2.h.onText("""{"type":"reply","text":"One. Two. Three.","speed":1.0}""")
        check("without server TTS each sentence is spoken as it arrives (first replaces, the rest queue) and the final reply is not spoken again", p2.spoken == listOf("One.", "Two.", "Three.") && p2.spokenQueue == listOf(false, true, true))
        f2.h.onText("""{"type":"reply","text":"Legacy whole reply.","speed":1.0}""")
        check("an older server (no sentence events) is still spoken as a whole reply", p2.spoken.last() == "Legacy whole reply." && p2.spokenQueue.last() == false && p2.spoken.size == 4)
        f2.h.onText(Json.obj("type" to "sentence", "text" to "Stale.", "index" to 0)); f2.h.onText("""{"type":"interrupt"}"""); f2.h.onText(Json.obj("type" to "sentence", "text" to "Fresh.", "index" to 0))
        check("after an interrupt the next reply starts a new spoken queue", p2.spokenQueue.last() == false && p2.stops == 1)
        val p3 = Probe(); val f3 = object : Transport { lateinit var h: TransportHandler
            override fun open(url: String, headers: Map<String, String>, handler: TransportHandler) { h = handler }
            override fun sendText(text: String): Boolean = true; override fun sendBinary(bytes: ByteArray): Boolean = true; override fun close(code: Int, reason: String) {} }
        val c3 = VoiceClient(f3, p3, VoiceClient.Config(streaming = true)); c3.connect("wss://h/x", "t"); f3.h.onOpen(); f3.h.onText("""{"type":"ready","sessionId":"s","sampleRate":16000,"wake":false,"language":"en","stt":true,"tts":true}""")
        for (seg in 0..2) { f3.h.onText("""{"type":"audio_start","mime":"audio/mpeg","bytes":3}"""); f3.h.onBinary(byteArrayOf(seg.toByte(), 1, 2)); f3.h.onText("""{"type":"audio_end"}""") }
        check("server audio arrives as ordered segments, each delivered whole", p3.played.size == 3 && p3.played.map { it.second[0].toInt() } == listOf(0, 1, 2) && p3.spoken.isEmpty())
    }
    val rp = ReconnectPolicy(); check("reconnect backoff doubles then caps", (0..7).map { rp.delayFor(it) } == listOf(1000L, 2000, 4000, 8000, 16000, 30000, 30000, 30000) && rp.delayFor(-5) == 1000L && rp.delayFor(500) == 30000L)
    val p = Probe(); val fake = object : Transport { val sent = ArrayList<String>(); lateinit var h: TransportHandler
        override fun open(url: String, headers: Map<String, String>, handler: TransportHandler) { h = handler; sent.add("OPEN $url ${headers["Authorization"]}") }
        override fun sendText(text: String): Boolean { sent.add(text); return true }; override fun sendBinary(bytes: ByteArray): Boolean { sent.add("BIN${bytes.size}"); return true }; override fun close(code: Int, reason: String) { sent.add("CLOSE") } }
    val c = VoiceClient(fake, p, VoiceClient.Config(language = "ig", wake = true, conversationId = "c_9")); check("frames are dropped before the socket is ready", !c.sendPcm(ByteArray(640)))
    c.connect("wss://h/ws/voice", "tok"); fake.h.onOpen(); val start = Json.parseObject(fake.sent[1])
    check("client sends Authorization and a correct start message", fake.sent[0] == "OPEN wss://h/ws/voice Bearer tok" && start["type"] == "start" && start["sampleRate"] == 16000L && start["language"] == "ig" && start["wake"] == true && start["conversationId"] == "c_9")
    fake.h.onText("""{"type":"ready","sessionId":"s","sampleRate":16000,"wake":true,"language":"ig","stt":true,"tts":true}"""); check("ready enables streaming", c.status == VoiceClient.Status.READY && c.sendPcm(ByteArray(640)))
    fake.h.onText("""{"type":"audio_start","mime":"audio/mpeg","bytes":10}"""); fake.h.onBinary(ByteArray(4)); fake.h.onText("""{"type":"audio_end"}"""); check("incomplete reply audio is discarded, never played", p.played.isEmpty() && p.events.any { it is Event.Error })
    fake.h.onText("""{"type":"audio_start","mime":"audio/mpeg","bytes":6}"""); fake.h.onBinary(ByteArray(2)); fake.h.onBinary(ByteArray(4)); fake.h.onText("""{"type":"audio_end"}"""); check("complete audio is assembled from chunks and played once", p.played.size == 1 && p.played[0].second.size == 6)
    fake.h.onText("""{"type":"audio_start","mime":"audio/mpeg","bytes":6}"""); fake.h.onBinary(ByteArray(3)); fake.h.onText("""{"type":"interrupt"}"""); fake.h.onBinary(ByteArray(3)); fake.h.onText("""{"type":"audio_end"}"""); check("interrupt stops speech and drops partial audio", p.played.size == 1 && p.stops == 1)
    c.cancel(); check("cancel stops locally and tells the server", p.stops == 2 && fake.sent.last().contains("cancel"))
    c.close(); fake.h.onClosed(1000, ""); check("a deliberate close is not reported as a failure", p.closedReason == null && c.status == VoiceClient.Status.DISCONNECTED)
}

fun main(args: Array<String>) {
    val scenario = args.getOrElse(2) { "unit" }
    if (scenario == "unit") { unit(); println(if (failures == 0) "ALL PASS" else "FAILURES $failures"); exitProcess(if (failures == 0) 0 else 1) }
    val url = args[0]; val token = args[1]
    fun connect(wake: Boolean = false, tokenToUse: String = token): Pair<VoiceClient, Probe> { val p = Probe(); val c = VoiceClient(JvmTransport(), p, VoiceClient.Config(wake = wake)); c.connect(url, tokenToUse); return c to p }
    when (scenario) {
        "basic" -> {
            val (c, p) = connect(); check("connects and receives ready (stt+tts)", p.waitFor { p.find<Event.Ready>() != null } && p.find<Event.Ready>()!!.stt && p.find<Event.Ready>()!!.tts && c.status == VoiceClient.Status.READY)
            say(c, 440)
            check("speech is transcribed", p.waitFor { p.find<Event.Transcript>() != null } && p.find<Event.Transcript>()!!.text == "Xoft, what time is it?")
            check("reply arrives and its audio is delivered whole", p.waitFor { p.played.isNotEmpty() } && p.find<Event.Reply>()!!.text.contains("time", true) && p.played[0].first == "audio/mpeg" && String(p.played[0].second).startsWith("FAKEMP3-${p.find<Event.Reply>()!!.text.take(20)}"))
            check("status passes through hearing, transcribing, thinking, speaking and back", p.waitFor { p.statuses.lastOrNull() == VoiceClient.Status.READY } && p.statuses.containsAll(listOf(VoiceClient.Status.HEARING, VoiceClient.Status.TRANSCRIBING, VoiceClient.Status.THINKING, VoiceClient.Status.SPEAKING)))
            val m = p.mark(); c.sendText("calculate 6*7"); check("text path works", p.waitFor { p.find<Event.Reply>(m) != null } && p.find<Event.Reply>(m)!!.text.contains("42")); c.close()
        }
        "wake" -> {
            val (c, p) = connect(wake = true); p.waitFor { p.find<Event.Ready>() != null }; say(c, 880)
            check("speech without the wake word is ignored", p.waitFor { p.find<Event.Ignored>() != null } && p.find<Event.Ignored>()!!.reason == "no wake word" && p.find<Event.Reply>() == null)
            val m = p.mark(); say(c, 440); check("wake word plus command is answered", p.waitFor { p.find<Event.Reply>(m) != null } && p.find<Event.Wake>(m) != null); c.close()
        }
        "gated" -> {
            val (c, p) = connect(); p.waitFor { p.find<Event.Ready>() != null }
            val pcm = quiet(4000) + tone(440, 900) + quiet(4000); var total = 0; var sent = 0; val gate = LocalGate(); val ch = FrameChunker(640)
            ch.feed(pcm, pcm.size) { f -> total += f.size; gate.feed(f) { sent += it.size; c.sendPcm(it) } }
            check("speech sent through the on-device gate is still understood by the server", p.waitFor { p.find<Event.Transcript>() != null } && p.find<Event.Transcript>()!!.text == "Xoft, what time is it?" && p.waitFor { p.find<Event.Reply>() != null })
            check("and it used under a third of the bandwidth", sent < total / 3) { "sent $sent of $total bytes" }; c.close()
        }
        "streaming" -> {
            val p = Probe(); val c = VoiceClient(JvmTransport(), p, VoiceClient.Config(streaming = true)); c.connect(url, token)
            check("streaming session is accepted", p.waitFor { p.find<Event.Ready>() != null }); c.sendText("calculate 6*7")
            check("sentences arrive, then the full reply", p.waitFor { p.find<Event.Reply>() != null && p.waitFor { c.status == VoiceClient.Status.READY } })
            val sentences = p.events.filterIsInstance<Event.Sentence>().map { it.text }
            check("the reply was cut into sentences", sentences.size >= 2 && sentences.joinToString(" ").contains("42")) { sentences.toString() }
            check("each sentence came back as its own audio segment, in order", p.waitFor { p.played.size == sentences.size } && p.played.map { String(it.second) } == sentences.map { "FAKEMP3-$it" }) { p.played.map { String(it.second) }.toString() }
            check("reply deltas were delivered before the final reply", p.events.indexOfFirst { it is Event.ReplyDelta } in 0 until p.events.indexOfFirst { it is Event.Reply }); c.close()
        }
        "localstream" -> {
            val p = Probe(); val c = VoiceClient(JvmTransport(), p, VoiceClient.Config(streaming = true)); c.connect(url, token); p.waitFor { p.find<Event.Ready>() != null }; c.sendText("calculate 6*7")
            check("sentences are spoken locally one by one, queued after the first", p.waitFor { p.find<Event.Reply>() != null } && p.spoken.size >= 2 && p.spokenQueue.first() == false && p.spokenQueue.drop(1).all { it }) { p.spoken.toString() }
            check("the whole reply is not spoken a second time", p.spoken.none { it.contains("Result of") && it.contains("42") } && p.played.isEmpty()); c.close()
        }
        "bargein" -> {
            val (c, p) = connect(); p.waitFor { p.find<Event.Ready>() != null }; say(c, 440)
            check("first reply starts being spoken", p.waitFor { c.status == VoiceClient.Status.SPEAKING }); val stopsBefore = p.stops; say(c, 880)
            check("speaking over it interrupts and stops playback", p.waitFor { p.stops > stopsBefore } && p.find<Event.Interrupt>() != null)
            check("only the new answer is ever played", p.waitFor(12000) { p.played.size == 1 } && !String(p.played[0].second).contains("time.now") && String(p.played[0].second).contains("offline mode")); Thread.sleep(1500); check("the cancelled answer never arrives later", p.played.size == 1); c.close()
        }
        "cancel" -> {
            val (c, p) = connect(); p.waitFor { p.find<Event.Ready>() != null }; say(c, 440); p.waitFor { c.status == VoiceClient.Status.SPEAKING }; val s = p.stops; c.cancel()
            check("cancel stops playback immediately", p.stops > s); Thread.sleep(1800); check("no audio is played after cancel", p.played.isEmpty() && p.waitFor { c.status == VoiceClient.Status.READY }); c.close()
        }
        "localtts" -> {
            val (c, p) = connect(); check("server reports no TTS", p.waitFor { p.find<Event.Ready>() != null } && !p.find<Event.Ready>()!!.tts); c.sendText("calculate 2+2")
            check("the reply is spoken locally by Android TextToSpeech", p.waitFor { p.spoken.isNotEmpty() } && p.spoken[0].contains("4") && p.played.isEmpty()); c.close()
        }
        "badtoken" -> {
            val (_, p) = connect(tokenToUse = "xoft_wrong"); check("a rejected token is a fatal, clearly worded error", p.waitFor { p.closedReason != null } && p.closedFatal && p.closedReason!!.contains("Unauthorized"))
        }
        else -> { println("FAIL unknown scenario $scenario"); failures++ }
    }
    println(if (failures == 0) "ALL PASS" else "FAILURES $failures"); exitProcess(if (failures == 0) 0 else 1)
}
