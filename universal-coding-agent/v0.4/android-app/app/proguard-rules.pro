# Keep kotlinx.serialization serializers
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.AnnotationsKt
-keepclassmembers class kotlinx.serialization.json.** {
    *** Companion;
}
-keep,includedescriptorclasses class com.ucagent.fe.data.**$$serializer { *; }
-keepclassmembers class com.ucagent.fe.data.** {
    *** Companion;
}
