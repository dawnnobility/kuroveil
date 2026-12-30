package com.kuroveil.dn.plugin

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.view.autofill.AutofillManager
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import androidx.annotation.RequiresApi
import com.kuroveil.dn.autofill.AutofillLocale

@InvokeArg
class OpenUrlArgs {
    var url: String? = null
}

@InvokeArg
class SetLanguageArgs {
    var language: String? = null
}

@TauriPlugin
class SystemPlugin(private val activity: Activity) : Plugin(activity) {

    @Command
    fun openUrl(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(OpenUrlArgs::class.java)
            val url = args.url
            if (url.isNullOrBlank()) {
                invoke.reject(MSG_SITE_OPEN_FAILED, "SITE_OPEN_FAILED")
                return
            }
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            activity.runOnUiThread {
                try {
                    activity.startActivity(intent)
                    invoke.resolve()
                } catch (e: Exception) {
                    invoke.reject(MSG_SITE_OPEN_FAILED, "SITE_OPEN_FAILED")
                }
            }
        } catch (e: Exception) {
            invoke.reject(MSG_SITE_OPEN_FAILED, "SITE_OPEN_FAILED")
        }
    }

    @Command
    fun autofillStatus(invoke: Invoke) {
        val result = JSObject()
        try {
            val available: Boolean
            val enabled: Boolean
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                available = isAutofillAvailableApi26()
                enabled = autofillManager()?.hasEnabledAutofillServices() == true
            } else {
                available = false
                enabled = false
            }
            result.put("available", available)
            result.put("enabled", enabled)
        } catch (e: Exception) {
            result.put("available", false)
            result.put("enabled", false)
        }
        invoke.resolve(result)
    }

    @Command
    fun openAutofillSettings(invoke: Invoke) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            invoke.reject(MSG_AUTOFILL_SETTINGS_FAILED, "AUTOFILL_SETTINGS_FAILED")
            return
        }
        try {
            openAutofillSettingsApi26(invoke)
        } catch (e: Exception) {
            invoke.reject(MSG_AUTOFILL_SETTINGS_FAILED, "AUTOFILL_SETTINGS_FAILED")
        }
    }

    @RequiresApi(Build.VERSION_CODES.O)
    private fun openAutofillSettingsApi26(invoke: Invoke) {
        val intent = Intent(
            Settings.ACTION_REQUEST_SET_AUTOFILL_SERVICE,
            Uri.parse("package:${activity.packageName}")
        ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        activity.runOnUiThread {
            try {
                activity.startActivity(intent)
                invoke.resolve()
            } catch (e: Exception) {
                invoke.reject(MSG_AUTOFILL_SETTINGS_FAILED, "AUTOFILL_SETTINGS_FAILED")
            }
        }
    }

    @Command
    fun setLanguage(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(SetLanguageArgs::class.java)
            val language = args.language
            if (language != AutofillLocale.LANG_ID && language != AutofillLocale.LANG_EN) {
                invoke.reject("Bahasa tidak didukung.", "INVALID_ENTRY")
                return
            }
            val prefs = activity.applicationContext.getSharedPreferences(
                AutofillLocale.PREFS_NAME,
                Context.MODE_PRIVATE
            )
            prefs.edit().putString(AutofillLocale.KEY_LANGUAGE, language).apply()
            invoke.resolve()
        } catch (e: Exception) {
            invoke.reject(e.message ?: "Gagal menyimpan bahasa.", "INVALID_ENTRY")
        }
    }

    @RequiresApi(Build.VERSION_CODES.O)
    private fun isAutofillAvailableApi26(): Boolean {
        if (!activity.packageManager.hasSystemFeature(PackageManager.FEATURE_AUTOFILL)) {
            return false
        }
        val manager = autofillManager() ?: return false
        return manager.isAutofillSupported
    }

    @RequiresApi(Build.VERSION_CODES.O)
    private fun autofillManager(): AutofillManager? =
        activity.getSystemService(Context.AUTOFILL_SERVICE) as? AutofillManager

    private companion object {
        const val MSG_SITE_OPEN_FAILED = "Tidak bisa membuka situs."
        const val MSG_AUTOFILL_SETTINGS_FAILED = "Tidak bisa membuka pengaturan isi otomatis."
    }
}
