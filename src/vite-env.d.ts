// Vite 环境变量类型（不引 vite/client，避免与 types: ["vitest/globals"] 冲突）
interface ImportMetaEnv {
  readonly VITE_DEEPSEEK_API_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
