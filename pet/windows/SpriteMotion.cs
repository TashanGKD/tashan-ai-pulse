using System;
using System.Collections.Generic;
using System.IO;
using System.Windows.Media.Imaging;

namespace TashanStone
{
    internal sealed class SpriteMotion
    {
        internal readonly IList<BitmapSource> Frames;
        internal readonly TimeSpan Delay;

        SpriteMotion(IList<BitmapSource> frames, int delayMs)
        {
            Frames = frames;
            Delay = TimeSpan.FromMilliseconds(Math.Max(20,delayMs));
        }

        internal static SpriteMotion Load(Stream source, int frameWidth, int frameHeight, int count, int delayMs)
        {
            var decoder = new PngBitmapDecoder(source, BitmapCreateOptions.PreservePixelFormat, BitmapCacheOption.OnLoad);
            if (decoder.Frames.Count != 1 || decoder.Frames[0].PixelWidth != frameWidth * count || decoder.Frames[0].PixelHeight != frameHeight)
                throw new InvalidDataException("Invalid animation sprite sheet");
            BitmapFrame sheet = decoder.Frames[0];
            var frames = new List<BitmapSource>(count);
            for (int index = 0; index < count; index++) {
                var frame = new CroppedBitmap(sheet, new System.Windows.Int32Rect(index * frameWidth, 0, frameWidth, frameHeight));
                frame.Freeze();
                frames.Add(frame);
            }
            return new SpriteMotion(frames, delayMs);
        }
    }
}
