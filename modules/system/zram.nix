# zram swap (основной swap системы)
{ ... }:
{
  zramSwap = {
    enable = true;
    algorithm = "zstd";
    memoryPercent = 60;
    priority = 100;
  };

  # Оптимизация ядра под zram + медленный HDD
  boot.kernel.sysctl = {
    "vm.swappiness" = 120;
    "vm.watermark_boost_factor" = 0;
    "vm.watermark_scale_factor" = 125;
    "vm.page-cluster" = 0;
    "vm.vfs_cache_pressure" = 50;

    # Абсолютные лимиты грязного кэша
    "vm.dirty_background_ratio" = 0;
    "vm.dirty_ratio" = 0;
    "vm.dirty_background_bytes" = 16777216; # 16 MiB
    "vm.dirty_bytes" = 67108864;            # 64 MiB

    "vm.dirty_writeback_centisecs" = 300;
    "vm.dirty_expire_centisecs" = 1500;
  };
}
