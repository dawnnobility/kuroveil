package com.kuroveil.dn.autofill

class AutofillBridge {
    companion object {
        init {
            System.loadLibrary("kuroveil_lib")
        }

        @JvmStatic
        external fun unlock(dataDir: String, password: String, webDomain: String?): String

        @JvmStatic
        external fun fill(token: String, entryId: String): String

        @JvmStatic
        external fun cancel(token: String)
    }
}
