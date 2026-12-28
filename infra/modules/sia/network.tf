# Optional fixed egress IP (var.static_egress): VPC, two private subnets, one NAT gateway,
# and an App Runner VPC connector. Its Elastic IP is what MongoDB Atlas allows.

data "aws_availability_zones" "available" {
  state = "available"
}

locals {
  azs = slice(data.aws_availability_zones.available.names, 0, 2)
}

resource "aws_vpc" "egress" {
  count                = var.static_egress ? 1 : 0
  cidr_block           = "10.40.0.0/16"
  enable_dns_hostnames = true
  tags                 = { Name = "sia-${var.env}" }
}

resource "aws_subnet" "public" {
  count             = var.static_egress ? 1 : 0
  vpc_id            = aws_vpc.egress[0].id
  cidr_block        = "10.40.0.0/24"
  availability_zone = local.azs[0]
  tags              = { Name = "sia-${var.env}-public" }
}

resource "aws_subnet" "private" {
  count             = var.static_egress ? 2 : 0
  vpc_id            = aws_vpc.egress[0].id
  cidr_block        = "10.40.${count.index + 10}.0/24"
  availability_zone = local.azs[count.index]
  tags              = { Name = "sia-${var.env}-private-${count.index}" }
}

resource "aws_internet_gateway" "egress" {
  count  = var.static_egress ? 1 : 0
  vpc_id = aws_vpc.egress[0].id
}

resource "aws_eip" "nat" {
  count  = var.static_egress ? 1 : 0
  domain = "vpc"
}

resource "aws_nat_gateway" "egress" {
  count         = var.static_egress ? 1 : 0
  allocation_id = aws_eip.nat[0].id
  subnet_id     = aws_subnet.public[0].id
  depends_on    = [aws_internet_gateway.egress]
}

resource "aws_route_table" "public" {
  count  = var.static_egress ? 1 : 0
  vpc_id = aws_vpc.egress[0].id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.egress[0].id
  }
}

resource "aws_route_table_association" "public" {
  count          = var.static_egress ? 1 : 0
  subnet_id      = aws_subnet.public[0].id
  route_table_id = aws_route_table.public[0].id
}

resource "aws_route_table" "private" {
  count  = var.static_egress ? 1 : 0
  vpc_id = aws_vpc.egress[0].id
  route {
    cidr_block     = "0.0.0.0/0"
    nat_gateway_id = aws_nat_gateway.egress[0].id
  }
}

resource "aws_route_table_association" "private" {
  count          = var.static_egress ? 2 : 0
  subnet_id      = aws_subnet.private[count.index].id
  route_table_id = aws_route_table.private[0].id
}

resource "aws_security_group" "apprunner" {
  count       = var.static_egress ? 1 : 0
  name        = "sia-${var.env}-apprunner-egress"
  description = "App Runner VPC connector: outbound only"
  vpc_id      = aws_vpc.egress[0].id
  egress {
    description = "HTTPS and MongoDB Atlas"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_apprunner_vpc_connector" "egress" {
  count              = var.static_egress ? 1 : 0
  vpc_connector_name = "sia-${var.env}-egress"
  subnets            = aws_subnet.private[*].id
  security_groups    = [aws_security_group.apprunner[0].id]
}
