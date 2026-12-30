# Самодостаточная системная команда rebuild: не зависит от direnv/devShell.
{ pkgs, ... }:
{
  environment.systemPackages = [
    (pkgs.writeShellApplication {
      name = "rebuild";
      # Всё, что нужно scripts/rebuild.py, приезжает вместе с обёрткой.
      runtimeInputs = with pkgs; [
        git
        nh
        noctalia
        doas
        (python3.withPackages (ps: [ ps.tomli-w ]))
      ];
      text = ''
        cd /home/kasiro/nixos-config
        exec python3 scripts/rebuild.py "$@"
      '';
    })
  ];
}
