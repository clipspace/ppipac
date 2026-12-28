package dev.ppipac.spike.data

import org.json.JSONArray
import org.json.JSONObject

/**
 * Bridge between the socket's `org.json` values and [RealtimeBatch]'s pure
 * map/list JSON shape. Only the wiring touches org.json; the batching rules
 * and their unit tests stay on plain Kotlin collections.
 */
object RealtimeJson {

    fun toMap(obj: JSONObject?): Map<String, Any?>? {
        if (obj == null) return null
        val out = LinkedHashMap<String, Any?>()
        val keys = obj.keys()
        while (keys.hasNext()) {
            val key = keys.next()
            out[key] = fromJsonValue(obj.opt(key))
        }
        return out
    }

    private fun fromJsonValue(value: Any?): Any? = when (value) {
        null, JSONObject.NULL -> null
        is JSONObject -> toMap(value)
        is JSONArray -> {
            val items = ArrayList<Any?>(value.length())
            for (i in 0 until value.length()) items.add(fromJsonValue(value.opt(i)))
            items
        }
        else -> value
    }

    fun toJson(data: Map<String, Any?>?): JSONObject? {
        if (data == null) return null
        val out = JSONObject()
        for ((key, value) in data) {
            out.put(key, toJsonValue(value))
        }
        return out
    }

    private fun toJsonValue(value: Any?): Any? = when (value) {
        null -> JSONObject.NULL
        is Map<*, *> -> {
            val obj = JSONObject()
            for ((key, nested) in value) {
                if (key is String) obj.put(key, toJsonValue(nested))
            }
            obj
        }
        is List<*> -> {
            val array = JSONArray()
            for (item in value) array.put(toJsonValue(item))
            array
        }
        else -> value
    }
}
