# Keep kotlinx.serialization generated serializers.
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.**
-keepclassmembers class kotlinx.serialization.json.** {
    *** Companion;
}
-keepclasseswithmembers class kotlinx.serialization.json.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep,includedescriptorclasses class dev.ppipac.android.**$$serializer { *; }
-keepclassmembers class dev.ppipac.android.** {
    *** Companion;
}
-keepclasseswithmembers class dev.ppipac.android.** {
    kotlinx.serialization.KSerializer serializer(...);
}
