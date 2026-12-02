// 前端不读取任何密钥类环境变量：DeepSeek Key 只在服务端或用户本地 localStorage。
// 保留该文件仅为兼容旧代码里残留的 import.meta.env 引用；不得在此声明任何 VITE_*_KEY。
interface ImportMetaEnv {}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
