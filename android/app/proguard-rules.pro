# 本机听写的运行库从 C++ 里按名字找这些类和字段
-keep class com.k2fsa.sherpa.onnx.** { *; }
# commons-compress 支持很多格式，这里只用 tar 和 bzip2，其余的库没有装
-dontwarn org.apache.commons.compress.**
-dontwarn org.tukaani.xz.**
-dontwarn com.github.luben.zstd.**
-dontwarn org.brotli.dec.**
-dontwarn org.objectweb.asm.**
