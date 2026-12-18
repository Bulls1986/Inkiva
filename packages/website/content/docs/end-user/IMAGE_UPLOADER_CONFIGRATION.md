# Image Uploader Configuration

## PicGo

PicGo is a CLI tool that uploads images to various cloud providers. See the [PicGo documentation](https://picgo.github.io/PicGo-Doc/en/guide/) for installation, configuration, and supported backends.

Once PicGo is installed and configured, point Inkiva at the PicGo executable in *Preferences → Image* and choose `upload` as the *image insert action* (or use it on demand from the image overlay).

## PicList (`BL-068`)

Inkiva also supports **PicList** as an image uploader in *Preferences → Image*. Point Inkiva to your local PicList executable or server endpoint using the same `upload` workflow.

## Custom CLI uploader (`BL-068`)

For custom scripts or internal asset pipelines, choose **Custom CLI** in *Preferences → Image* and specify the CLI command that accepts local image paths and returns the uploaded URL on stdout.
