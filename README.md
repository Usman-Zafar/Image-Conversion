# Image Conversion Service

A simple HTTP service that converts images to WebP format with automatic resizing and compression.  
This service is designed to be used as a backend utility, particularly with **n8n workflows**.

## Setup

1. Install dependencies:
```bash
npm install
````

2. Start the server:

```bash
npm start
```

The server will run on port **3000** by default.
You can change this by setting the `PORT` environment variable.

## Server Connection

```bash
ssh -i ~/.ssh/n8n-connection-servers root@128.140.57.19
```

## API Endpoint

### POST /convert

Converts an image to WebP format with the following logic:

* Resizes the image to the requested width (maintaining aspect ratio).
* Iteratively reduces quality until the file size is under the requested limit.

**Request:**

* Method: `POST`
* Content-Type: `multipart/form-data`
* Body:

  * `image`: The image file to convert (**required**)
  * `width`: Desired image width in pixels (**optional**, defaults to `1200`)
  * `size`: Maximum output file size in KB (**optional**, defaults to `150`)

**Response:**

* Content-Type: `image/webp`
* Body: The converted WebP image as a binary buffer

**Example using curl:**

```bash
curl -X POST \
  -F "image=@input.jpg" \
  -F "width=1200" \
  -F "size=150" \
  http://localhost:3000/convert --output converted.webp
```

**Example using n8n:**

1. Use the **HTTP Request** node.
2. Set method to `POST`.
3. Set URL to your service endpoint (e.g., `http://localhost:3000/convert`).
4. Set body type to **Form-Data**.
5. Add form fields:

   * `image`: Upload your image file.
   * `width`: Desired width (e.g., `1200`).
   * `size`: Max size in KB (e.g., `150`).

## Error Handling

The service will return appropriate HTTP status codes and error messages:

* `400`: Bad Request (e.g., missing image).
* `500`: Internal Server Error (conversion failed).

## Notes

* Uses **Sharp** for image resizing and WebP conversion.
* Uploads are handled entirely **in memory** (no temp files created).
* Supported input formats include JPEG, PNG, and other common image formats.
* The service maintains the original aspect ratio when resizing.