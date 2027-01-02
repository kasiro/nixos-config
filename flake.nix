{
  description = "Kasiro's NixOS configuration";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-26.11";
    nixpkgs-unstable.url = "github:NixOS/nixpkgs/nixos-unstable";
    nixpkgs-steam.url = "github:NixOS/nixpkgs/2786a2a72088ecf32aea5b3ec52099e6a7cff78f";
    home-manager = {
      url = "github:nix-community/home-manager/release-26.11";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    luciole.url = "github:noctalia-dev/luciole/cachix";
    rustyfiles.url = "github:smykoff/rustyfiles.nix";
    nixGL = {
      url = "github:nix-community/nixGL?rev=4306ae1d15adf3d386f1462b330d4f2648404711";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    llm-agents = {
      url = "github:numtide/llm-agents.nix";
    };
    nix-flatpak.url = "github:gmodena/nix-flatpak?rev=02656785ab214fa1c9655f1beaaf0269eeeec2ca";
    chaotic.url = "github:chaotic-cx/nyx/main";
    # Обход DPI (ТСПУ). Пин на проверенный rev: апстрим молодой, ветку не держим.
    zapret2-nix = {
      url = "github:ZenonEl/zapret2-nix?rev=fcf0d5c9f9debba423144c59940d0c6fea4da13f";
    };
    # hermes-agent.url = "github:NousResearch/hermes-agent?rev=31a161a6d2b9169dddf6633c096fe038e6925d0f";
    hyprland.url = "github:hyprwm/Hyprland/main";
    # HM-модуль noctalia (programs.noctalia, settings → TOML)
    noctalia.url = "github:noctalia-dev/noctalia";
    # Desktop shell поверх niri (не включаем programs.yami: он меняет GDM на greetd)
    yami = {
      url = "github:Trendorin/yami";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs =
    {
      self,
      nixpkgs,
      nixpkgs-unstable,
      home-manager,
      chaotic,
      # hermes-agent,
      hyprland,
      nixpkgs-steam,
      zapret2-nix,
      yami,
      ...
    }@inputs:
    let
      system = "x86_64-linux";
      pkgs-unstable = nixpkgs-unstable.legacyPackages.${system};
      pkgs-steam = import nixpkgs-steam {
        inherit system;
        config.allowUnfree = true;
      };
    in
    {
      nixosConfigurations.nixos = nixpkgs.lib.nixosSystem {
        inherit system;
        specialArgs = { inherit inputs pkgs-steam yami; };
        modules = [
          ./configuration.nix
          home-manager.nixosModules.home-manager
          chaotic.nixosModules.default {
            _module.args.pkgs-unstable = pkgs-unstable;
            nixpkgs.overlays = [
              (final: prev: {
                opencode = pkgs-unstable.opencode;
              })
            ];
            home-manager.extraSpecialArgs = { inherit inputs yami; };
            home-manager.backupFileExtension = "hm-backup";
            home-manager.users.kasiro = import ./home/kasiro;
            home-manager.users.whitepeach = import ./home/whitepeach;
            home-manager.useGlobalPkgs = true;
            home-manager.useUserPackages = true;
            home-manager.startAsUserService = true;
          }
        ];
      };

      devShells.x86_64-linux.default = let
          pkgs = nixpkgs.legacyPackages.x86_64-linux;
        in pkgs.mkShell {
          packages = with pkgs; [
            # Python с нужными библиотеками (дубль home-manager — но devshell изолирован)
            (python3.withPackages (ps: with ps; [
              tomli
              tomli-w
              plyvel
              rich
              i3ipc
            ]))
            # Линтеры для nix (опционально, но полезно)
            deadnix    # мёртвый код
            statix     # антипаттерны
            nixfmt  # форматтер
            nixd
            git
            nh
          ];
          shellHook = ''
            echo "🔧 nixos-config devshell"
            echo "   python3: $(python3 --version)"
            echo "   nixfmt:  $(nixfmt --version 2>/dev/null || echo 'not found')"
          '';
        };
      
    };
}
