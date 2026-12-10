{ pkgs, ... }: {
  services.ollama = {
    enable = true;
    package = pkgs.ollama-vulkan;
    # Опционально: предзагрузка моделей при старте системы
    # loadModels = [
    #   "deepseek-r1:1.5b"
    #   "mimo-v2.6:9b"
    #   # "huihui_ai/Qwen3.8-abliterated:27b"
    # ];
  };
}
