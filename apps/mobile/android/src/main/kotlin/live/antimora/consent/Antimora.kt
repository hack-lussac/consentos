package live.antimora.consent

import android.content.Context
import android.os.Handler
import android.os.Looper
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.security.SecureRandom
import java.util.concurrent.Executors

/** One consent purpose, as set up in ANTIMORA > Consent. */
data class Purpose(
    val key: String,
    val name: String,
    val description: String,
    val isEssential: Boolean,
    val text: String,
    val version: Int,
)

/**
 * ANTIMORA consent for Android. No third-party libraries.
 *
 *   Antimora.init(applicationContext, "https://api.example.com", "<website key>")
 *   Antimora.load { purposes -> ...show your own screen, or Antimora.acceptAll { } ... }
 *   if (Antimora.isGranted("analytics")) startAnalytics()
 *
 * Register the app in ANTIMORA > Websites > Mobile apps first (it is added as app://<your package name>).
 * Callbacks run on the main thread.
 */
object Antimora {
    const val VERSION = "android-1.0.0"

    private lateinit var prefs: android.content.SharedPreferences
    private lateinit var base: String
    private lateinit var key: String
    private lateinit var appId: String
    private val io = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private var purposes: List<Purpose> = emptyList()
    private val random = SecureRandom()

    fun init(context: Context, apiBase: String, websiteKey: String) {
        prefs = context.getSharedPreferences("antimora_consent", Context.MODE_PRIVATE)
        base = apiBase.trimEnd('/')
        key = websiteKey
        appId = context.packageName
    }

    /** Your own anonymous ID for this install. Created once; sent with each choice so it can be withdrawn later. */
    val subjectId: String
        get() {
            var id = prefs.getString("subject", null)
            if (id == null || id.length < 16) {
                val chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
                id = (1..32).map { chars[random.nextInt(chars.length)] }.joinToString("")
                prefs.edit().putString("subject", id).apply()
            }
            return id!!
        }

    /** The purposes to ask about. Also keeps the list for [isGranted]. */
    fun load(onResult: (Result<List<Purpose>>) -> Unit) = run(onResult) {
        val json = JSONObject(http("GET", "/public/v1/w/$key/config", null).second)
        val arr = json.getJSONArray("purposes")
        val list = (0 until arr.length()).map {
            val p = arr.getJSONObject(it)
            Purpose(
                p.getString("key"), p.getString("name"), p.optString("description", ""),
                p.optBoolean("isEssential", false), p.optString("text", ""), p.optInt("version", 1),
            )
        }
        purposes = list
        list
    }

    /** True when the person agreed to this purpose. Essential purposes are always true. False until they choose. */
    fun isGranted(purpose: String): Boolean {
        if (purposes.any { it.key == purpose && it.isEssential }) return true
        return prefs.getString("granted", "")!!.split(',').contains(purpose)
    }

    /** True once the person has made a choice, so you know whether to show your consent screen. */
    fun hasChoice(): Boolean = prefs.getBoolean("chosen", false)

    fun acceptAll(onDone: (Result<Unit>) -> Unit) = decide(purposes.associate { it.key to true }, onDone)

    fun rejectAll(onDone: (Result<Unit>) -> Unit) = decide(purposes.associate { it.key to false }, onDone)

    /** Withdraw everything (for a "withdraw consent" button in your settings). */
    fun withdrawAll(onDone: (Result<Unit>) -> Unit) = decide(purposes.associate { it.key to false }, onDone, withdraw = true)

    /**
     * Save the person's choices: purpose key -> true (agreed) or false (declined).
     * Stored on the device first, then sent to ANTIMORA. If the network fails the choice still applies on the device
     * and the Result is a failure so you can retry.
     */
    fun decide(choices: Map<String, Boolean>, onDone: (Result<Unit>) -> Unit, withdraw: Boolean = false) {
        val optional = choices.filterKeys { k -> purposes.none { it.key == k && it.isEssential } }
        val granted = optional.filterValues { it }.keys
        prefs.edit().putString("granted", granted.joinToString(",")).putBoolean("chosen", true).apply()
        if (optional.isEmpty()) {
            main.post { onDone(Result.success(Unit)) }
            return
        }
        run(onDone) {
            val decisions = JSONArray()
            for ((k, yes) in optional) {
                decisions.put(JSONObject().put("purpose", k).put("action", if (yes) "grant" else if (withdraw) "withdraw" else "deny"))
            }
            val body = JSONObject()
                .put("subjectRef", subjectId)
                .put("decisions", decisions)
                .put("method", "banner")
                .put("sdkVersion", VERSION)
            val (code, text) = http("POST", "/public/v1/w/$key/consents", body.toString())
            if (code != 201) throw IllegalStateException("ANTIMORA answered $code: $text")
        }
    }

    // ------------------------------------------------------------------ internals

    private fun <T> run(onDone: (Result<T>) -> Unit, work: () -> T) {
        io.execute {
            val r = runCatching(work)
            main.post { onDone(r) }
        }
    }

    private fun http(method: String, path: String, body: String?): Pair<Int, String> {
        val c = URL(base + path).openConnection() as HttpURLConnection
        c.requestMethod = method
        c.connectTimeout = 8000
        c.readTimeout = 8000
        c.setRequestProperty("Accept", "application/json")
        // Apps have no website address: the registered app id stands in for it.
        c.setRequestProperty("Origin", "app://$appId")
        if (body != null) {
            c.doOutput = true
            c.setRequestProperty("Content-Type", "application/json")
            c.outputStream.use { it.write(body.toByteArray()) }
        }
        val code = c.responseCode
        val stream = if (code in 200..399) c.inputStream else c.errorStream
        val text = stream?.bufferedReader()?.use { it.readText() } ?: ""
        c.disconnect()
        return code to text
    }
}
