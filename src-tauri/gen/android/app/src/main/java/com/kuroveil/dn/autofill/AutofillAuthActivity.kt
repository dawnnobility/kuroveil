package com.kuroveil.dn.autofill

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.service.autofill.Dataset
import android.service.autofill.FillResponse
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.autofill.AutofillId
import android.view.autofill.AutofillManager
import android.view.autofill.AutofillValue
import android.view.inputmethod.EditorInfo
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.ListView
import android.widget.RemoteViews
import android.widget.TextView
import androidx.annotation.RequiresApi
import com.kuroveil.dn.R
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

@RequiresApi(Build.VERSION_CODES.O)
class AutofillAuthActivity : Activity() {

    private var formView: View? = null
    private var passwordInput: EditText? = null
    private var openButton: Button? = null
    private var messageView: TextView? = null
    private var candidatesView: ListView? = null
    private var targetView: TextView? = null
    private var warningView: TextView? = null

    private var autofillIds: Array<AutofillId> = emptyArray()
    private var usernameId: AutofillId? = null
    private var passwordId: AutofillId? = null
    private var webDomain: String? = null
    private var targetPackage: String = ""
    private var targetLabel: String = ""
    private var nativeApp: Boolean = false

    // Token hanya hidup di memori activity; tidak pernah ditulis atau di-log.
    private var sessionToken: String? = null
    private var candidateEntries: List<Candidate> = emptyList()
    private var busy = false
    private var cancelled = false
    private var succeeded = false

    private val worker: ExecutorService = Executors.newSingleThreadExecutor()

    override fun attachBaseContext(newBase: Context) {
        super.attachBaseContext(AutofillLocale.wrap(newBase))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.setFlags(
            WindowManager.LayoutParams.FLAG_SECURE,
            WindowManager.LayoutParams.FLAG_SECURE
        )

        autofillIds = readAutofillIds(intent)
        if (autofillIds.isEmpty()) {
            setResult(RESULT_CANCELED)
            finish()
            return
        }
        // Layanan mengirim id dengan urutan [username?, kata sandi]; yang terakhir selalu kata sandi.
        passwordId = autofillIds.last()
        usernameId = if (autofillIds.size >= 2) autofillIds[autofillIds.size - 2] else null
        webDomain = intent.getStringExtra(EXTRA_WEB_DOMAIN)?.trim()?.takeIf { it.isNotEmpty() }
        targetPackage = intent.getStringExtra(EXTRA_TARGET_PACKAGE)?.trim().orEmpty()
        targetLabel = intent.getStringExtra(EXTRA_TARGET_LABEL)?.trim().orEmpty()
        nativeApp = intent.getBooleanExtra(EXTRA_NATIVE_APP, false)

        setContentView(R.layout.autofill_auth)
        title = getString(R.string.autofill_title)

        formView = findViewById(R.id.autofill_form)
        passwordInput = findViewById(R.id.autofill_password)
        openButton = findViewById(R.id.autofill_open)
        messageView = findViewById(R.id.autofill_message)
        candidatesView = findViewById(R.id.autofill_candidates)
        targetView = findViewById(R.id.autofill_target)
        warningView = findViewById(R.id.autofill_warning)
        renderTarget()

        openButton?.setOnClickListener { attemptUnlock() }
        passwordInput?.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_DONE) {
                attemptUnlock()
                true
            } else {
                false
            }
        }
        candidatesView?.setOnItemClickListener { _, _, position, _ ->
            onCandidateSelected(position)
        }
    }

    @Suppress("DEPRECATION", "OVERRIDE_DEPRECATION")
    override fun onBackPressed() {
        if (!succeeded) {
            cancelBeforeSuccess()
        }
        finish()
    }

    override fun onStop() {
        if (!succeeded) {
            cancelBeforeSuccess()
        }
        super.onStop()
    }

    override fun onDestroy() {
        if (!succeeded) {
            cancelBeforeSuccess()
        }
        worker.shutdown()
        super.onDestroy()
    }

    private fun renderTarget() {
        val identity = when {
            targetLabel.isNotEmpty() && targetPackage.isNotEmpty() && targetLabel != targetPackage ->
                "$targetLabel ($targetPackage)"
            targetLabel.isNotEmpty() -> targetLabel
            else -> targetPackage
        }
        val target = targetView
        if (target != null) {
            target.text = if (identity.isEmpty()) "" else getString(R.string.autofill_target, identity)
            target.visibility = if (identity.isEmpty()) View.GONE else View.VISIBLE
        }
        warningView?.visibility = if (nativeApp) View.VISIBLE else View.GONE
    }

    private fun attemptUnlock() {
        if (busy || cancelled || succeeded) return
        val password = passwordInput?.text?.toString().orEmpty()
        if (password.isEmpty()) {
            showMessage(R.string.autofill_invalid)
            return
        }
        val dataDir = applicationContext.dataDir.absolutePath
        val domain = webDomain
        setLoading(true)
        clearMessage()
        try {
            worker.execute {
                val raw = try {
                    AutofillBridge.unlock(dataDir, password, domain)
                } catch (e: Throwable) {
                    null
                }
                runOnUiThread {
                    if (cancelled || succeeded || isFinishing || isDestroyed) {
                        if (!succeeded) {
                            discardSessionFromUnparsed(raw)
                        }
                        return@runOnUiThread
                    }
                    handleUnlockResult(raw)
                }
            }
        } catch (e: Exception) {
            setLoading(false)
            showMessage(R.string.autofill_error)
        }
    }

    private fun handleUnlockResult(raw: String?) {
        val obj = parseJson(raw)
        if (obj == null) {
            setLoading(false)
            showMessage(R.string.autofill_error)
            return
        }
        if (!obj.optBoolean("ok", false)) {
            setLoading(false)
            val code = jsonText(obj, "code")
            when (code) {
                "INVALID_CREDENTIALS" -> showMessage(R.string.autofill_invalid)
                "TOO_MANY_ATTEMPTS" -> {
                    val seconds = obj.optInt("retryAfterSeconds", 0).coerceAtLeast(0)
                    showMessage(R.string.autofill_throttle, seconds)
                }
                "STORAGE_FAILED" -> showMessage(R.string.autofill_storage_failed)
                else -> showMessage(R.string.autofill_error)
            }
            return
        }

        val token = jsonText(obj, "token")
        if (token.isEmpty()) {
            setLoading(false)
            showMessage(R.string.autofill_error)
            return
        }
        sessionToken = token

        val entries = parseEntries(obj.optJSONArray("entries"))
        val siteMismatch = obj.optBoolean("siteMismatch", false)

        setLoading(false)
        passwordInput?.text?.clear()
        formView?.visibility = View.GONE

        candidateEntries = entries
        candidatesView?.adapter = CandidateAdapter(this, entries)
        candidatesView?.visibility = if (entries.isEmpty()) View.GONE else View.VISIBLE

        when {
            entries.isEmpty() -> showMessage(R.string.autofill_empty)
            siteMismatch -> showMessage(R.string.autofill_mismatch)
            else -> clearMessage()
        }
    }

    private fun onCandidateSelected(position: Int) {
        if (busy || cancelled || succeeded) return
        val candidate = candidateEntries.getOrNull(position) ?: return
        val currentToken = sessionToken
        if (currentToken == null) {
            showSessionExpired()
            return
        }
        val passwordTarget = passwordId
        if (passwordTarget == null) {
            showMessage(R.string.autofill_error)
            return
        }
        // Token langsung dianggap dikonsumsi fill; jangan dibatalkan lewat cancel.
        sessionToken = null
        setLoading(true)
        try {
            worker.execute {
                val raw = try {
                    AutofillBridge.fill(currentToken, candidate.id)
                } catch (e: Throwable) {
                    null
                }
                runOnUiThread {
                    if (cancelled || succeeded || isFinishing || isDestroyed) {
                        return@runOnUiThread
                    }
                    handleFillResult(raw, candidate, passwordTarget)
                }
            }
        } catch (e: Exception) {
            cancelTokenAsync(currentToken)
            returnToForm(R.string.autofill_error)
        }
    }

    @Suppress("DEPRECATION")
    private fun handleFillResult(
        raw: String?,
        candidate: Candidate,
        passwordTarget: AutofillId
    ) {
        val obj = parseJson(raw)
        if (obj == null) {
            setLoading(false)
            showMessage(R.string.autofill_error)
            return
        }
        if (!obj.optBoolean("ok", false)) {
            val code = jsonText(obj, "code")
            if (code == "SESSION_EXPIRED") {
                showSessionExpired()
            } else {
                setLoading(false)
                showMessage(R.string.autofill_error)
            }
            return
        }
        if (!obj.has("password") || obj.isNull("password")) {
            setLoading(false)
            showMessage(R.string.autofill_error)
            return
        }

        // fill yang sukses sudah mengonsumsi token di Rust.
        sessionToken = null

        val username = jsonText(obj, "username")
        val password = obj.optString("password", "")

        try {
            val presentation = RemoteViews(packageName, R.layout.autofill_dataset)
            presentation.setTextViewText(
                R.id.autofill_dataset_title,
                candidate.title.ifBlank { getString(R.string.app_name) }
            )
            val builder = Dataset.Builder(presentation)
            usernameId?.let { id ->
                if (username.isNotEmpty()) {
                    builder.setValue(id, AutofillValue.forText(username))
                }
            }
            builder.setValue(passwordTarget, AutofillValue.forText(password))
            val dataset = builder.build()

            val result = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                Intent().putExtra(AutofillManager.EXTRA_AUTHENTICATION_RESULT, dataset)
            } else {
                val response = FillResponse.Builder().addDataset(dataset).build()
                Intent().putExtra(AutofillManager.EXTRA_AUTHENTICATION_RESULT, response)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                result.putExtra(
                    AutofillManager.EXTRA_AUTHENTICATION_RESULT_EPHEMERAL_DATASET,
                    true
                )
            }
            succeeded = true
            setResult(RESULT_OK, result)
            finish()
        } catch (e: Exception) {
            setLoading(false)
            showMessage(R.string.autofill_error)
        }
    }

    private fun showSessionExpired() {
        returnToForm(R.string.autofill_session_expired)
    }

    private fun returnToForm(resId: Int) {
        sessionToken = null
        candidateEntries = emptyList()
        candidatesView?.adapter = null
        candidatesView?.visibility = View.GONE
        setLoading(false)
        formView?.visibility = View.VISIBLE
        passwordInput?.text?.clear()
        showMessage(resId)
        passwordInput?.requestFocus()
    }

    private fun cancelBeforeSuccess() {
        if (succeeded) return
        cancelled = true
        val current = sessionToken
        sessionToken = null
        if (current != null) {
            cancelTokenAsync(current)
        }
        setResult(RESULT_CANCELED)
    }

    private fun cancelTokenAsync(token: String) {
        val task = Runnable {
            try {
                AutofillBridge.cancel(token)
            } catch (e: Throwable) {
                // Abaikan; sesi Rust akan kedaluwarsa sendiri.
            }
        }
        try {
            worker.execute(task)
        } catch (e: Exception) {
            try {
                Thread(task).start()
            } catch (ignored: Exception) {
                // Tidak ada yang bisa dilakukan.
            }
        }
    }

    private fun discardSessionFromUnparsed(raw: String?) {
        val obj = parseJson(raw) ?: return
        if (!obj.optBoolean("ok", false)) return
        val token = jsonText(obj, "token")
        if (token.isNotEmpty()) {
            cancelTokenAsync(token)
        }
    }

    private fun setLoading(loading: Boolean) {
        busy = loading
        openButton?.isEnabled = !loading
        passwordInput?.isEnabled = !loading
        candidatesView?.isEnabled = !loading
    }

    private fun showMessage(resId: Int, formatArg: Int? = null) {
        val view = messageView ?: return
        view.text = if (formatArg == null) {
            getString(resId)
        } else {
            getString(resId, formatArg)
        }
        view.visibility = View.VISIBLE
    }

    private fun clearMessage() {
        val view = messageView ?: return
        view.text = ""
        view.visibility = View.GONE
    }

    private fun parseJson(raw: String?): JSONObject? {
        if (raw.isNullOrEmpty()) return null
        return try {
            JSONObject(raw)
        } catch (e: Exception) {
            null
        }
    }

    private fun jsonText(obj: JSONObject, key: String): String {
        if (obj.isNull(key)) return ""
        return obj.optString(key, "")
    }

    private fun parseEntries(array: JSONArray?): List<Candidate> {
        if (array == null) return emptyList()
        val entries = ArrayList<Candidate>(array.length())
        for (i in 0 until array.length()) {
            val item = array.optJSONObject(i) ?: continue
            val id = jsonText(item, "id")
            if (id.isEmpty()) continue
            entries.add(
                Candidate(
                    id = id,
                    title = jsonText(item, "title"),
                    username = jsonText(item, "username")
                )
            )
        }
        return entries
    }

    @Suppress("DEPRECATION")
    private fun readAutofillIds(source: Intent?): Array<AutofillId> {
        val raw = source?.getParcelableArrayExtra(EXTRA_AUTOFILL_IDS) ?: return emptyArray()
        val ids = ArrayList<AutofillId>(raw.size)
        for (item in raw) {
            if (item is AutofillId) {
                ids.add(item)
            }
        }
        return ids.toTypedArray()
    }

    private data class Candidate(
        val id: String,
        val title: String,
        val username: String
    )

    private class CandidateAdapter(
        context: Context,
        entries: List<Candidate>
    ) : ArrayAdapter<Candidate>(context, android.R.layout.simple_list_item_2, entries) {
        override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
            val view = convertView ?: LayoutInflater.from(context)
                .inflate(android.R.layout.simple_list_item_2, parent, false)
            val candidate = getItem(position)
            val titleView = view.findViewById<TextView>(android.R.id.text1)
            val subtitleView = view.findViewById<TextView>(android.R.id.text2)
            val title = candidate?.title.orEmpty()
            titleView.text = title.ifEmpty { context.getString(R.string.app_name) }
            val username = candidate?.username.orEmpty()
            subtitleView.text = username
            subtitleView.visibility = if (username.isEmpty()) View.GONE else View.VISIBLE
            return view
        }
    }

    companion object {
        const val EXTRA_AUTOFILL_IDS = "com.kuroveil.dn.extra.AUTOFILL_IDS"
        const val EXTRA_WEB_DOMAIN = "com.kuroveil.dn.extra.WEB_DOMAIN"
        const val EXTRA_TARGET_PACKAGE = "com.kuroveil.dn.extra.TARGET_PACKAGE"
        const val EXTRA_TARGET_LABEL = "com.kuroveil.dn.extra.TARGET_LABEL"
        const val EXTRA_NATIVE_APP = "com.kuroveil.dn.extra.NATIVE_APP"
    }
}
