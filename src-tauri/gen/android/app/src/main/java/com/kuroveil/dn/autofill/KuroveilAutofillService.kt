package com.kuroveil.dn.autofill

import android.app.PendingIntent
import android.app.assist.AssistStructure
import android.content.Intent
import android.os.Build
import android.os.CancellationSignal
import android.service.autofill.AutofillService
import android.service.autofill.Dataset
import android.service.autofill.FillCallback
import android.service.autofill.FillRequest
import android.service.autofill.FillResponse
import android.service.autofill.SaveCallback
import android.service.autofill.SaveRequest
import android.text.InputType
import android.view.View
import android.view.autofill.AutofillId
import android.widget.RemoteViews
import androidx.annotation.RequiresApi
import com.kuroveil.dn.R
import java.util.Locale
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

@RequiresApi(Build.VERSION_CODES.O)
class KuroveilAutofillService : AutofillService() {

    private val executor: ExecutorService = Executors.newSingleThreadExecutor()

    override fun onFillRequest(
        request: FillRequest,
        cancellationSignal: CancellationSignal,
        callback: FillCallback
    ) {
        try {
            executor.execute {
                val response = try {
                    if (cancellationSignal.isCanceled) null else buildResponse(request)
                } catch (e: Exception) {
                    null
                }
                callback.onSuccess(response)
            }
        } catch (e: Exception) {
            callback.onSuccess(null)
        }
    }

    override fun onSaveRequest(request: SaveRequest, callback: SaveCallback) {
        callback.onSuccess()
    }

    override fun onDisconnected() {
        super.onDisconnected()
    }

    override fun onDestroy() {
        executor.shutdown()
        super.onDestroy()
    }

    @Suppress("DEPRECATION")
    private fun buildResponse(request: FillRequest): FillResponse? {
        val structure = request.fillContexts.lastOrNull()?.structure ?: return null
        val targetPackage = structure.activityComponent?.packageName
        if (targetPackage == packageName) return null

        val target = findTarget(structure) ?: return null
        val nativeApp = target.webDomain.isNullOrBlank()
        // Activity membaca id terakhir sebagai field kata sandi dan sebelumnya sebagai username.
        val ids = ArrayList<AutofillId>(2)
        target.usernameId?.let { ids.add(it) }
        ids.add(target.passwordId)

        val intent = Intent(this, AutofillAuthActivity::class.java).apply {
            putExtra(AutofillAuthActivity.EXTRA_AUTOFILL_IDS, ids.toTypedArray())
            putExtra(AutofillAuthActivity.EXTRA_WEB_DOMAIN, target.webDomain ?: "")
            putExtra(AutofillAuthActivity.EXTRA_TARGET_PACKAGE, targetPackage ?: "")
            putExtra(AutofillAuthActivity.EXTRA_TARGET_LABEL, appLabel(targetPackage))
            putExtra(AutofillAuthActivity.EXTRA_NATIVE_APP, nativeApp)
        }
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            PendingIntent.FLAG_CANCEL_CURRENT or PendingIntent.FLAG_MUTABLE
        } else {
            PendingIntent.FLAG_CANCEL_CURRENT
        }
        val pendingIntent = PendingIntent.getActivity(
            this,
            requestCodeCounter.incrementAndGet(),
            intent,
            flags
        ) ?: return null

        val title = AutofillLocale.wrap(this).getString(R.string.autofill_title)
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            // Autentikasi tingkat dataset: Dataset yang dikembalikan activity
            // menggantikan dataset ini lalu langsung mengisi field.
            val presentation = RemoteViews(packageName, R.layout.autofill_dataset)
            presentation.setTextViewText(R.id.autofill_dataset_title, title)
            val dataset = Dataset.Builder(presentation).apply {
                target.usernameId?.let { setValue(it, null) }
                setValue(target.passwordId, null)
                setAuthentication(pendingIntent.intentSender)
            }.build()
            FillResponse.Builder()
                .addDataset(dataset)
                .build()
        } else {
            // API 26-27 memakai autentikasi tingkat respons; activity mengembalikan FillResponse.
            val presentation = RemoteViews(packageName, R.layout.autofill_presentation)
            presentation.setTextViewText(R.id.autofill_presentation_title, title)
            FillResponse.Builder()
                .setAuthentication(ids.toTypedArray(), pendingIntent.intentSender, presentation)
                .build()
        }
    }

    private fun appLabel(packageName: String?): String {
        if (packageName.isNullOrBlank()) return ""
        return try {
            val info = packageManager.getApplicationInfo(packageName, 0)
            packageManager.getApplicationLabel(info).toString()
        } catch (e: Exception) {
            packageName
        }
    }

    private fun findTarget(structure: AssistStructure): FillTarget? {
        val allNodes = ArrayList<AssistStructure.ViewNode>()
        val windowCount = structure.windowNodeCount
        for (i in 0 until windowCount) {
            val root = structure.getWindowNodeAt(i)?.rootViewNode ?: continue
            collectNodes(root, allNodes)
        }
        if (allNodes.isEmpty()) return null

        var webDomain: String? = null
        for (node in allNodes) {
            val domain = node.webDomain
            if (!domain.isNullOrBlank()) {
                webDomain = domain
                break
            }
        }

        val fields = ArrayList<AssistStructure.ViewNode>()
        for (node in allNodes) {
            if (node.autofillId != null && node.visibility == View.VISIBLE) {
                fields.add(node)
            }
        }
        if (fields.isEmpty()) return null

        var passwordIndex = -1
        for (i in fields.indices) {
            if (isPasswordField(fields[i])) {
                passwordIndex = i
                break
            }
        }
        if (passwordIndex < 0) return null
        val passwordId = fields[passwordIndex].autofillId ?: return null

        var usernameId: AutofillId? = null
        for (i in fields.indices) {
            if (i == passwordIndex) continue
            val node = fields[i]
            if (isPasswordCandidate(fields[i])) continue
            if (looksLikeUsername(node)) {
                usernameId = node.autofillId
                break
            }
        }
        if (usernameId == null) {
            for (i in passwordIndex - 1 downTo 0) {
                val node = fields[i]
                if (isPasswordCandidate(node)) continue
                if (isTextInputType(node.inputType)) {
                    usernameId = node.autofillId
                    break
                }
            }
        }
        return FillTarget(usernameId, passwordId, webDomain)
    }

    private fun collectNodes(
        node: AssistStructure.ViewNode,
        out: MutableList<AssistStructure.ViewNode>
    ) {
        out.add(node)
        val count = node.childCount
        for (i in 0 until count) {
            val child = node.getChildAt(i)
            if (child != null) {
                collectNodes(child, out)
            }
        }
    }

    private fun isPasswordCandidate(node: AssistStructure.ViewNode): Boolean =
        isPasswordField(node) || isPasswordInputType(node.inputType)

    private fun isPasswordField(node: AssistStructure.ViewNode): Boolean {
        val hints = hintsOf(node)
        val isNew = hints.any { hint ->
            hint == "newpassword" ||
                hint == "new_password" ||
                hint == "new-password" ||
                hint.contains("new") ||
                hint.contains("baru")
        }
        if (isNew) return false
        if (hints.any { it.contains("password") || it.contains("passwd") }) return true
        return isPasswordInputType(node.inputType)
    }

    private fun isPasswordInputType(inputType: Int): Boolean {
        if ((inputType and InputType.TYPE_MASK_CLASS) != InputType.TYPE_CLASS_TEXT) {
            return false
        }
        return when (inputType and InputType.TYPE_MASK_VARIATION) {
            InputType.TYPE_TEXT_VARIATION_PASSWORD,
            InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD,
            InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD -> true
            else -> false
        }
    }

    private fun isTextInputType(inputType: Int): Boolean =
        (inputType and InputType.TYPE_MASK_CLASS) == InputType.TYPE_CLASS_TEXT

    private fun looksLikeUsername(node: AssistStructure.ViewNode): Boolean {
        val hints = hintsOf(node)
        if (hints.any {
                it.contains("username") ||
                    it.contains("email") ||
                    it.contains("user") ||
                    it.contains("login")
            }
        ) {
            return true
        }
        if ((node.inputType and InputType.TYPE_MASK_CLASS) != InputType.TYPE_CLASS_TEXT) {
            return false
        }
        return when (node.inputType and InputType.TYPE_MASK_VARIATION) {
            InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS,
            InputType.TYPE_TEXT_VARIATION_WEB_EMAIL_ADDRESS -> true
            else -> false
        }
    }

    private fun hintsOf(node: AssistStructure.ViewNode): List<String> {
        val hints = node.autofillHints ?: return emptyList()
        return hints.mapNotNull { it?.lowercase(Locale.ROOT) }
    }

    private data class FillTarget(
        val usernameId: AutofillId?,
        val passwordId: AutofillId,
        val webDomain: String?
    )

    private companion object {
        val requestCodeCounter = AtomicInteger(0x1000)
    }
}
