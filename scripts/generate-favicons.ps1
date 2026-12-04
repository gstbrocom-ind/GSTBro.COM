Add-Type -AssemblyName System.Drawing

$sourceLogoPath = Join-Path $PSScriptRoot "..\apps\web\public\brand\gstbro-logo.png"
$destDir = Join-Path $PSScriptRoot "..\apps\web\public"

if (-not (Test-Path $sourceLogoPath)) {
    throw "Source logo not found at $sourceLogoPath"
}

$sourceImage = [System.Drawing.Image]::FromFile($sourceLogoPath)

function Resize-Logo {
    param(
        [System.Drawing.Image]$src,
        [int]$size,
        [int]$padding = 0,
        [string]$bgHex = ""
    )

    $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality

    if (-not [string]::IsNullOrEmpty($bgHex)) {
        $g.Clear([System.Drawing.ColorTranslator]::FromHtml($bgHex))
    } else {
        $g.Clear([System.Drawing.Color]::Transparent)
    }

    $drawSize = $size - (2 * $padding)
    $destRect = New-Object System.Drawing.Rectangle($padding, $padding, $drawSize, $drawSize)
    $g.DrawImage($src, $destRect)
    $g.Dispose()
    return $bmp
}

function Write-IcoFile {
    param(
        [System.Drawing.Bitmap[]]$bitmaps,
        [string]$outputPath
    )

    $fs = [System.IO.File]::Create($outputPath)
    $bw = New-Object System.IO.BinaryWriter($fs)

    # ICONDIR header
    $bw.Write([uint16]0) # Reserved
    $bw.Write([uint16]1) # Type (1 = ICO)
    $bw.Write([uint16]$bitmaps.Count)

    $pngBytesList = New-Object System.Collections.Generic.List[byte[]]
    foreach ($bmp in $bitmaps) {
        $ms = New-Object System.IO.MemoryStream
        $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
        $pngBytesList.Add($ms.ToArray())
        $ms.Dispose()
    }

    [uint32]$offset = [uint32](6 + (16 * $bitmaps.Count))
    for ($i = 0; $i -lt $bitmaps.Count; $i++) {
        $bmp = $bitmaps[$i]
        $bytes = $pngBytesList[$i]

        [byte]$w = if ($bmp.Width -ge 256) { [byte]0 } else { [byte]$bmp.Width }
        [byte]$h = if ($bmp.Height -ge 256) { [byte]0 } else { [byte]$bmp.Height }

        $bw.Write([byte]$w)
        $bw.Write([byte]$h)
        $bw.Write([byte]0)
        $bw.Write([byte]0)
        $bw.Write([uint16]1)
        $bw.Write([uint16]32)
        $bw.Write([uint32]$bytes.Length)
        $bw.Write([uint32]$offset)

        $offset += [uint32]$bytes.Length
    }

    foreach ($bytes in $pngBytesList) {
        $bw.Write($bytes)
    }

    $bw.Dispose()
    $fs.Dispose()
}

Write-Host "Generating favicons from $sourceLogoPath into $destDir..."

$bmp16 = Resize-Logo -src $sourceImage -size 16
$bmp16.Save((Join-Path $destDir "favicon-16x16.png"), [System.Drawing.Imaging.ImageFormat]::Png)

$bmp32 = Resize-Logo -src $sourceImage -size 32
$bmp32.Save((Join-Path $destDir "favicon-32x32.png"), [System.Drawing.Imaging.ImageFormat]::Png)

$bmp48 = Resize-Logo -src $sourceImage -size 48
$bmp48.Save((Join-Path $destDir "favicon-48x48.png"), [System.Drawing.Imaging.ImageFormat]::Png)

$bmp96 = Resize-Logo -src $sourceImage -size 96
$bmp96.Save((Join-Path $destDir "favicon-96x96.png"), [System.Drawing.Imaging.ImageFormat]::Png)

# Apple Touch Icon (180x180) with solid brand navy background (#050B18) for iOS home screens
$bmp180 = Resize-Logo -src $sourceImage -size 180 -padding 10 -bgHex "#050B18"
$bmp180.Save((Join-Path $destDir "apple-touch-icon.png"), [System.Drawing.Imaging.ImageFormat]::Png)

$bmp192 = Resize-Logo -src $sourceImage -size 192
$bmp192.Save((Join-Path $destDir "android-chrome-192x192.png"), [System.Drawing.Imaging.ImageFormat]::Png)
$bmp192.Save((Join-Path $destDir "favicon-192x192.png"), [System.Drawing.Imaging.ImageFormat]::Png)

$bmp512 = Resize-Logo -src $sourceImage -size 512
$bmp512.Save((Join-Path $destDir "android-chrome-512x512.png"), [System.Drawing.Imaging.ImageFormat]::Png)
$bmp512.Save((Join-Path $destDir "favicon-512x512.png"), [System.Drawing.Imaging.ImageFormat]::Png)

Write-IcoFile -bitmaps @($bmp16, $bmp32, $bmp48, $bmp96) -outputPath (Join-Path $destDir "favicon.ico")

$bmp16.Dispose()
$bmp32.Dispose()
$bmp48.Dispose()
$bmp96.Dispose()
$bmp180.Dispose()
$bmp192.Dispose()
$bmp512.Dispose()
$sourceImage.Dispose()

Write-Host "All favicons generated successfully!"
