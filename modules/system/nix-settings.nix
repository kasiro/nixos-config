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
    cores = 2;
    
    download-buffer-size = 268435456;
    http-connections = 4;
    max-substitution-jobs = 2;
    stalled-download-timeout = 120;
    download-attempts = 5;
    http2 = false;
    
    # Кэширование — все публичные кэши
    auto-optimise-store = false;
    accept-flake-config = true;
    builders-use-substitutes = true;
    substituters = [
      "https://cache.nixos-cuda.org"
      "https://nyx-cache.chaotic.cx/?priority=5"
      "https://nix-community.cachix.org?priority=10"
      "https://cache.nixos.org?priority=40"
      "https://hyprland.cachix.org"
      "https://nixpkgs-wayland.cachix.org"
      "https://nix-gaming.cachix.org"
      "https://nixpkgs-python.cachix.org"
      "https://devenv.cachix.org"
    ];
    trusted-public-keys = [
      "cache.nixos-cuda.org:74DUi4Ye579gUqzH4ziL9IyiJBlDpMRn9MBN8oNan9M="
      "nyx-cache.chaotic.cx:dJxTrgMC3V3cFfyIiBQDQorG6k1LsqurH/srpMSq7qk="
      "nix-community.cachix.org-1:mB9FSh9qf2dCimDSUo8Zy7bkq5CX+/rkCWyvRCYg3Fs="
      "cache.nixos.org-1:6NCHdD59X431o0gWypbMrAURkbJ16ZPMQFGspcDShjY="
      "hyprland.cachix.org-1:a7pgxzMz7+chwVL3/pzj6jIBMioiJM7ypFP8PwtkuGc="
      "nixpkgs-wayland.cachix.org-1:3lwxaILxMRkVhehr5StQprHdEo4IrE8sRho9R9HOLYA="
      "nix-gaming.cachix.org-1:nbjlureqMbRAxR1gJ/f3hxemL9svXaZF/Ees8vCUUs4="
      "nixpkgs-python.cachix.org-1:hxjI7pFxTyuTHn2NkvWCrAUcNZLNS3ZAvfYNuYifcEU="
      "devenv.cachix.org-1:w1cLUi8dv3hnoSPGAuibQv+f9TZLr6cv/Hm9XgU50cw="
    ];
    
    # GC для экономии места на HDD
    min-free = 1 * 1024 * 1024 * 1024;   # 1GB минимально
    max-free = 4 * 1024 * 1024 * 1024;   # 4GB целевой запас
    
    # Прочее
    keep-outputs = false;
    keep-derivations = true;
    allowed-users = [ "kasiro" "whitepeach" "hyprstack" ];
    experimental-features = [ "nix-command" "flakes" ];
  };

  # Сборка мусора — отключено (nh clean делает это)
  nix.gc.automatic = false;

  # Дедупликация store
  nix.optimise.automatic = false;
}
