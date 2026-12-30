# Всё, что касается nix-демона: производительность, GC, политики
{ ... }:
{
  # Разрешаем unfree-пакеты (obsidian и т.п.)
  nixpkgs.config.allowUnfree = true;
  
  documentation = {
    enable = false;
    man = {
      enable = false;
      cache.enable = false;   # каноническое имя; generateCaches — obsolete-алиас
      man-db.manualPages = [ ];      # не линковать /share/man вообще
    };
    info.enable = false;
    doc.enable = false;
    dev.enable = false;
    nixos.enable = false;
  };

  nix.settings = {
    # Параллелизм (HDD + 8GB RAM)
    max-jobs = 1;
    cores = 3;
    
    download-buffer-size = 268435456;
    http-connections = 4;
    max-substitution-jobs = 2;
    stalled-download-timeout = 120;
    filetransfer-retry-attempts = 3;   # повторы при временных ошибках загрузки
    http2 = false;
    
    # Кэширование — все публичные кэши
    builders-use-substitutes = true;
    substituters = [
      "https://hyprland.cachix.org"
      "https://cache.nixos.org?priority=40"
      "https://cache.nixos-cuda.org"
      "https://noctalia.cachix.org"
      "https://bennu.cachix.org"
    ];
    trusted-public-keys = [
      "nyx-cache.chaotic.cx:dJxTrgMC3V3cFfyIiBQDQorG6k1LsqurH/srpMSq7qk="
      "cache.nixos.org-1:6NCHdD59X431o0gWypbMrAURkbJ16ZPMQFGspcDShjY="
      "hyprland.cachix.org-1:a7pgxzMz7+chwVL3/pzj6jIBMioiJM7ypFP8PwtkuGc="
      "cache.nixos-cuda.org:74DUi4Ye579gUqzH4ziL9IyiJBlDpMRn9MBN8oNan9M="
      "noctalia.cachix.org-1:pCOR47nnMEo5thcxNDtzWpOxNFQsBRglJzxWPp3dkU4="
      "bennu.cachix.org-1:E+Sn0e5rPRSZreRVPQ+kCKXRFxL/0mxu3BiD6+FXXAg="
    ];
    
    # GC для экономии места на HDD
    min-free = 1 * 1024 * 1024 * 1024;   # 1GB минимально
    max-free = 4 * 1024 * 1024 * 1024;   # 4GB целевой запас
    
    # Прочее
    keep-outputs = true;
    keep-derivations = true;
    allowed-users = [ "kasiro" "whitepeach" ];
    trusted-users = [ "@wheel" ];
    experimental-features = [ "nix-command" "flakes" ];
  };

  # Сборка мусора — отключено (nh clean делает это)
  nix.gc.automatic = false;

  # Дедупликация store
  nix.optimise.automatic = true;

  # Не запускать пропущенный nix-optimise сразу после resume
  nix.optimise.persistent = false;

  # Пониженные приоритеты демона nix (не мешать десктопу на HDD)
  nix.daemonCPUSchedPolicy = "idle";
  nix.daemonIOSchedClass = "idle";

  # Модуль chaotic добавляет nyx-cache поверх нашего списка — отключаем
  chaotic.nyx.cache.enable = false;
}
