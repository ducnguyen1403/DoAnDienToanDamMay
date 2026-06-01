const { S3Client, GetObjectCommand, PutObjectCommand } = require("@aws-sdk/client-s3");
const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, PutCommand } = require("@aws-sdk/lib-dynamodb");
const sharp = require("sharp"); // Chuyển hẳn sang dùng Sharp

const s3 = new S3Client({
    endpoint: "http://localhost.localstack.cloud:4566", 
    region: "us-east-1",
    credentials: { accessKeyId: "mock", secretAccessKey: "mock" },
    forcePathStyle: true,
});

const dbClient = new DynamoDBClient({
    endpoint: "http://localhost.localstack.cloud:4566", 
    region: "us-east-1",
    credentials: { accessKeyId: "mock", secretAccessKey: "mock" }
});
const docClient = DynamoDBDocumentClient.from(dbClient);

exports.handler = async (event) => {
    console.log("➔ Lambda kích hoạt bằng Sharp!");
    
    for (const record of event.Records) {
        try {
            const s3Event = JSON.parse(record.body);
            if (!s3Event.Records) continue;

            for (const s3Record of s3Event.Records) {
                const bucketName = s3Record.s3.bucket.name;
                const objectKey = decodeURIComponent(s3Record.s3.object.key.replace(/\+/g, " "));

                console.log(`➔ Đang tải file từ S3: ${objectKey}`);
                const s3Response = await s3.send(new GetObjectCommand({ Bucket: bucketName, Key: objectKey }));
                const chunks = [];
                for await (let chunk of s3Response.Body) { chunks.push(chunk); }
                const imageBuffer = Buffer.concat(chunks);

                console.log("➔ Đang xử lý ảnh (Resize + Watermark) bằng Sharp...");
                
                // 1. Lấy kích thước ảnh gốc để tính toán vị trí đặt chữ đóng dấu
                const metadata = await sharp(imageBuffer).metadata();
                const width = 500; // Chiều rộng mới sau khi resize
                const height = Math.round((metadata.height / metadata.width) * width);

                // 2. Tạo một lớp chữ dập nổi (Watermark) bằng SVG để đè lên ảnh
                const svgText = `
                    <svg width="${width}" height="${height}">
                        <style>
                            .title { fill: #fff; font-size: 24px; font-weight: bold; font-family: sans-serif; opacity: 0.8; }
                        </style>
                        <text x="20" y="${height - 30}" class="title">TRONG DUC CLOUD</text>
                    </svg>
                `;
                const svgBuffer = Buffer.from(svgText);

                // 3. Tiến hành xử lý ảnh: Tác vụ 1 (Resize) + Tác vụ 2 (Watermark) + Tác vụ 3 (Convert sang JPEG)
                const processedImageBuffer = await sharp(imageBuffer)
                    .resize(width) // Co ảnh về chiều rộng 500px
                    .composite([{ input: svgBuffer, top: 0, left: 0 }]) // Đè chữ lên ảnh
                    .jpeg({ quality: 85 }) // Xuất định dạng JPEG chuẩn
                    .toBuffer();

                const outputKey = `processed-${objectKey}`;
                console.log(`➔ Đang đẩy ảnh đã xử lý lên S3 Output: ${outputKey}`);
                
                await s3.send(new PutObjectCommand({
                    Bucket: "image-output-bucket",
                    Key: outputKey,
                    Body: processedImageBuffer,
                    ContentType: "image/jpeg"
                }));

                console.log("➔ Đang lưu dữ liệu Metadata vào DynamoDB...");
                await docClient.send(new PutCommand({
                    TableName: "ImageMetadata",
                    Item: {
                        ImageId: objectKey,
                        OriginalBucket: bucketName,
                        OutputKey: outputKey,
                        FileSize: processedImageBuffer.length,
                        ProcessedAt: new Date().toISOString(),
                        Status: "COMPLETED"
                    }
                }));

                console.log(` ✅ ĐÃ HOÀN TẤT XỬ LÝ VỚI SHARP: ${objectKey}`);
            }
        } catch (error) {
            console.error(" ❌ LỖI TRONG LUỒNG XỬ LÝ SHARP: ", error);
            throw error; 
        }
    }
};