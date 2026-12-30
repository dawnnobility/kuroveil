package com.kuroveil.dn.autofill

import android.content.Context
import android.content.res.Configuration
import java.util.Locale

object AutofillLocale {
    const val PREFS_NAME = "kuroveil_native"
    const val KEY_LANGUAGE = "language"
    const val LANG_ID = "id"
    const val LANG_EN = "en"

    fun normalize(language: String?): String =
        if (language == LANG_EN) LANG_EN else LANG_ID

    fun language(context: Context): String {
        val prefs = context.applicationContext
            .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return normalize(prefs.getString(KEY_LANGUAGE, LANG_ID))
    }

    fun wrap(context: Context): Context {
        val locale = Locale.forLanguageTag(language(context))
        val configuration = Configuration(context.resources.configuration)
        configuration.setLocale(locale)
        return context.createConfigurationContext(configuration)
    }
}
